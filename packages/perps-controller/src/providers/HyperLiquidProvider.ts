import { CaipAccountId, hasProperty, isHexString } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import type {
  ExchangeClient,
  InfoClient,
  UserAbstractionResponse,
} from '@nktkas/hyperliquid';
import { HyperliquidError } from '@nktkas/hyperliquid';
import { BigNumber } from 'bignumber.js';
import { v4 as uuidv4 } from 'uuid';

import type { CandlePeriod } from '../constants/chartConfig.js';
import {
  PERPS_EVENT_PROPERTY,
  PERPS_EVENT_VALUE,
} from '../constants/eventNames.js';
import {
  BASIS_POINTS_DIVISOR,
  BUILDER_FEE_CONFIG,
  canonicalizeHyperLiquidDexes,
  FEE_RATES,
  HYPERLIQUID_ORDER_CAPABILITIES,
  getBridgeInfo,
  getChainId,
  HIP3_ASSET_MARKET_TYPES,
  HIP3_FEE_CONFIG,
  HIP3_MARGIN_CONFIG,
  HYPERLIQUID_ACCOUNT_SUPPORT_RECHECK_MS,
  HYPERLIQUID_ASSET_NAMES,
  HYPERLIQUID_CONFIG,
  HYPERLIQUID_WITHDRAWAL_MINUTES,
  isCrossMarginSupported,
  REFERRAL_CONFIG,
  TRADING_DEFAULTS,
  USDC_DECIMALS,
  USDC_SYMBOL,
} from '../constants/hyperLiquidConfig.js';
import { DETAILED_ORDER_TYPES, isTPSLOrder } from '../constants/orderTypes.js';
import {
  CHASE_ORDER_CONFIG,
  CHASE_ORDER_STATUS,
  STREAM_RETRY_CONFIG,
  DECIMAL_PRECISION_CONFIG,
  HYPERLIQUID_TWAP_LIMITS,
  MAX_TIMEOUT_MS,
  ORDER_SLIPPAGE_CONFIG,
  PERFORMANCE_CONFIG,
  PERPS_CONSTANTS,
  PROVIDER_CONFIG,
  SUBSCRIPTION_CLOID_CONFIG,
  TP_SL_CONFIG,
  WITHDRAWAL_CONSTANTS,
} from '../constants/perpsConfig.js';
import { PERPS_TRANSACTIONS_HISTORY_CONSTANTS } from '../constants/transactionsHistoryConfig.js';
import {
  createHistoryReadError,
  OrderDiscoveryError,
  PerpsControllerError,
} from '../errors.js';
import { isTransportDispatchTracked } from '../internal/guardedHyperLiquidClient.js';
import { calculateHip3RebalanceAmount } from '../internal/hyperLiquidHip3Rebalance.js';
import { PERPS_ERROR_CODES } from '../perpsErrorCodes.js';
import type { PerpsErrorCode } from '../perpsErrorCodes.js';
import {
  AgentSignerUnavailableError,
  getAgentAccountKey,
  isAgentSignerUnavailableError,
} from '../services/agentSigner.js';
import { hasErrorInCauseChain } from '../services/causeChain.js';
import { DexDiscoveryCacheManager } from '../services/DexDiscoveryCacheManager.js';
import {
  HyperLiquidClientService,
  WebSocketConnectionState,
} from '../services/HyperLiquidClientService.js';
import type { HyperLiquidWalletParams } from '../services/HyperLiquidClientService.js';
import { HyperLiquidSubscriptionService } from '../services/HyperLiquidSubscriptionService.js';
import type { RestingOrderAckContext } from '../services/HyperLiquidSubscriptionService.js';
import { HyperLiquidWalletService } from '../services/HyperLiquidWalletService.js';
import {
  TradingReadinessCache,
  PerpsSigningCache,
} from '../services/TradingReadinessCache.js';
import type {
  FrontendOrder,
  OrderType as HyperLiquidOrderType,
  OrderProcessingStatus,
  SDKOrderParams,
  MetaResponse,
  HyperLiquidAbstractionMode,
  PerpsAssetCtx,
  SpotMetaResponse,
} from '../types/hyperliquid-types.js';
import {
  HL_ABSTRACTION_WIRE,
  HL_UNIFIED_ACCOUNT_MODE,
  hyperLiquidModeFoldsSpot,
  isHyperLiquidStandardMode,
} from '../types/hyperliquid-types.js';
import { PerpsAnalyticsEvent } from '../types/index.js';
import type {
  AccountState,
  AssetRoute,
  BatchCancelOrdersParams,
  CancelOrderParams,
  CancelOrderResult,
  CancelOrdersResult,
  ChaseOrder,
  WaitingChaseSettled,
  ChaseOrderMaxDistanceReached,
  ChaseOrderStatus,
  CandleData,
  ClosePositionParams,
  ClosePositionsParams,
  ClosePositionsResult,
  CrossLiquidationEstimate,
  CrossMarginSummary,
  DepositParams,
  DisconnectResult,
  EditOrderParams,
  EstimateCrossLiquidationParams,
  FeeCalculationParams,
  FeeCalculationResult,
  Funding,
  GetAccountStateParams,
  PerpsAccountSupport,
  GetAvailableDexsParams,
  GetFundingParams,
  GetHistoricalPortfolioParams,
  GetMarketsParams,
  GetOrderCapabilitiesParams,
  GetMarginAdjustmentLimitsParams,
  GetMarginModeLockParams,
  GetScalePriceLadderParams,
  GetOrderFillsParams,
  GetPublicTradesParams,
  GetOrdersParams,
  GetOrFetchFillsParams,
  GetPositionsParams,
  GetSupportedPathsParams,
  GetUserDataSnapshotParams,
  HistoricalPortfolioResult,
  HyperLiquidCredentials,
  InitializeResult,
  PerpsAgentAccount,
  PerpsAgentSigner,
  PerpsPlatformDependencies,
  PerpsProvider,
  PerpsProviderType,
  PerpsScalePriceLadder,
  LiquidationPriceParams,
  LiveDataConfig,
  MaintenanceMarginParams,
  PositionModifyPreviewParams,
  PositionModifyPreviewSource,
  PositionModifyPreviewResult,
  MarginResult,
  MarketInfo,
  Order,
  OrderFill,
  OrderParams,
  OrderResult,
  ScaleOrderChild,
  PerpsMarketData,
  DirectProviderOrderCapabilities,
  DirectProviderScalePriceLadderUnavailableReason,
  Position,
  PositionTriggerOrder,
  PublicTrade,
  ReadyToTradeResult,
  SubscribeAccountParams,
  SubscribeCandlesParams,
  SubscribeOICapsParams,
  SubscribeAvailableToTradeParams,
  SubscribeOrderBookParams,
  SubscribeOrderFillsParams,
  SubscribeOrdersParams,
  SubscribeChaseOrderChangesParams,
  SubscribeMarketChangesParams,
  SubscribeTwapOrdersParams,
  SubscribePositionsParams,
  SubscribePricesParams,
  SubscribePublicTradesParams,
  ToggleTestnetResult,
  TransferBetweenDexsParams,
  TransferBetweenDexsResult,
  TwapOrder,
  TwapOrderFill,
  TwapOrderStatus,
  UpdateMarginParams,
  UpdatePositionTPSLParams,
  PositionTPSLLeg,
  ReplacePositionTPSLLegParams,
  UserHistoryItem,
  WithdrawParams,
  WithdrawResult,
  RawLedgerUpdate,
  PerpsReadOptions,
  PerpsUserDataSnapshot,
  PerpsFeeResolution,
  MarginMode,
  MarginModeLockReason,
  MarginAdjustmentLimits,
  PerpsMarginModeLock,
  PerpsTradingAgentValidity,
  SubscribeConnectionLatencyParams,
  SubscribeMarginAdjustmentLimitsParams,
  SubscribeTradingAgentValidityParams,
} from '../types/index.js';
import type { PerpsControllerMessengerBase } from '../types/messenger.js';
import type { OrderType, StrategyOrderType } from '../types/perps-types.js';
import type {
  ExtendedAssetMeta,
  ExtendedPerpDex,
} from '../types/perps-types.js';
import {
  getCrossCollateral,
  addSpotBalanceToAccountState,
  aggregateAccountStates,
} from '../utils/accountUtils.js';
import {
  boundTwapExecution,
  isChaseOrderRunning,
  reconcileTwapExecution,
  supersedesTwapOrder,
} from '../utils/advancedOrders.js';
import {
  batchRouteRefusal,
  hasConflictingBatchRoute,
} from '../utils/batchRoute.js';
import { isValidCapabilitySymbol } from '../utils/capabilitySymbols.js';
import { resolveCloseSelection } from '../utils/closePositions.js';
import {
  PERPS_ERROR_ACTION,
  PERPS_ERROR_COMPONENT,
  PERPS_ERROR_OPERATION,
  attachProviderErrorCause,
  createPerpsErrorContext,
} from '../utils/errorContext.js';
import type {
  PerpsErrorTags,
  PerpsLoggerOptions,
} from '../utils/errorContext.js';
import {
  ensureError,
  getHyperLiquidWriteGuardCode,
  isHyperLiquidMultiSigRequiredError,
  isHyperLiquidUserNotFoundError,
  isKeyringLockedError,
  normalizeHyperLiquidError,
} from '../utils/errorUtils.js';
import { shouldDeferUnifiedAccountSetup } from '../utils/hyperLiquidAbstraction.js';
import {
  adaptAccountStateFromSDK,
  adaptHyperLiquidLedgerUpdateToUserHistoryItem,
  adaptMarketFromSDK,
  adaptOrderFromSDK,
  adaptPositionFromSDK,
  adaptPositionTriggerOrderFromSDK,
  adaptPublicTradesFromHyperLiquid,
  adaptTpslLinkageToGrouping,
  buildAssetMapping,
  buildHyperLiquidFillId,
  formatHyperLiquidPrice,
  formatHyperLiquidSize,
  HYPERLIQUID_SCALE_CLOID_MARKER,
  HYPERLIQUID_ZERO_HASH,
  parseAssetName,
  readScaleGroupId,
} from '../utils/hyperLiquidAdapter.js';
import {
  isMarginRemovalAllowed,
  previewHyperLiquidCrossPositionModify,
  previewHyperLiquidIsolatedPositionModify,
  projectHyperLiquidCrossPositionModify,
  resolveHyperLiquidMarginTiers,
} from '../utils/hyperLiquidPositionPreview.js';
import type {
  HyperLiquidCrossAccount,
  HyperLiquidMarginTier,
} from '../utils/hyperLiquidPositionPreview.js';
import { normalizeHyperLiquidScalePriceLadder } from '../utils/hyperLiquidScaleOrders.js';
import {
  createErrorResult,
  getMaxOrderValue,
  getSupportedPaths,
  validateAssetSupport,
  validateBalance,
  validateCoinExists,
  validateDepositParams,
  validateOrderParams,
  validateWithdrawalParams,
} from '../utils/hyperLiquidValidation.js';
import type { StrategyOrderValidationParams } from '../utils/hyperLiquidValidation.js';
import { generatePerpsId } from '../utils/idUtils.js';
import { calculateMaxRemovableMargin } from '../utils/marginAdjustment.js';
import { transformMarketData } from '../utils/marketDataTransform.js';
import {
  compileMarketPattern,
  shouldIncludeMarket,
} from '../utils/marketUtils.js';
import type { CompiledMarketPattern } from '../utils/marketUtils.js';
import {
  buildOrdersArray,
  calculateFinalPositionSize,
  calculateOrderPriceAndSize,
  computeChaseQuotePrice,
  floorToSizeDecimals,
  formatPartialTpslSize,
  getPriceTick,
  measuredDistanceBps,
  splitScaleSizes,
  validateOrderPrecision,
} from '../utils/orderCalculations.js';
import {
  getTriggerDirection,
  getTriggerExecution,
  isLimitExecutionOrderType,
  isStrategyOrderType,
  isTriggerOrderType,
  resolvePositionTriggerSummaryPrice,
  SCALE_ORDER_COUNT,
  toSDKTimeInForce,
} from '../utils/orderTypes.js';
import {
  assertExpectedPosition,
  toPositionTpslLegPrices,
} from '../utils/positionProtection.js';
import {
  createStandaloneInfoClient,
  queryStandaloneClearinghouseStates,
} from '../utils/standaloneInfoClient.js';
import { parseBoundedNonNegativeDecimal } from '../utils/stringParseUtils.js';
import {
  markSubscriptionCloid,
  quantizeBuilderFeeTenthsBps,
} from '../utils/subscriptionFeeWaiver.js';
// getStreamManagerInstance removed: use this.#deps.streamManager instead

const HISTORICAL_ORDER_TYPE_BY_DETAILED_TYPE = {
  [DETAILED_ORDER_TYPES.LIMIT]: 'limit',
  [DETAILED_ORDER_TYPES.MARKET]: 'market',
  [DETAILED_ORDER_TYPES.STOP_LIMIT]: 'limit',
  [DETAILED_ORDER_TYPES.STOP_MARKET]: 'market',
  [DETAILED_ORDER_TYPES.TAKE_PROFIT_LIMIT]: 'limit',
  [DETAILED_ORDER_TYPES.TAKE_PROFIT_MARKET]: 'market',
  [DETAILED_ORDER_TYPES.TWAP_SLICE]: 'market',
  [DETAILED_ORDER_TYPES.VAULT_CLOSE]: 'market',
  [DETAILED_ORDER_TYPES.SPOT_DUST_CONVERSION]: 'market',
} as const satisfies Record<HyperLiquidOrderType, Order['orderType']>;

const HISTORICAL_ORDER_STATUS_BY_SDK_STATUS = {
  open: 'open',
  filled: 'filled',
  triggered: 'triggered',
  canceled: 'canceled',
  marginCanceled: 'canceled',
  vaultWithdrawalCanceled: 'canceled',
  openInterestCapCanceled: 'canceled',
  selfTradeCanceled: 'canceled',
  reduceOnlyCanceled: 'canceled',
  siblingFilledCanceled: 'canceled',
  delistedCanceled: 'canceled',
  liquidatedCanceled: 'canceled',
  outcomeSettledCanceled: 'canceled',
  scheduledCancel: 'canceled',
  internalCancel: 'canceled',
  reduceOnlyRejected: 'canceled',
  rejected: 'rejected',
  tickRejected: 'rejected',
  minTradeNtlRejected: 'rejected',
  perpMarginRejected: 'rejected',
  badAloPxRejected: 'rejected',
  iocCancelRejected: 'rejected',
  badTriggerPxRejected: 'rejected',
  marketOrderNoLiquidityRejected: 'rejected',
  positionIncreaseAtOpenInterestCapRejected: 'rejected',
  positionFlipAtOpenInterestCapRejected: 'rejected',
  tooAggressiveAtOpenInterestCapRejected: 'rejected',
  openInterestIncreaseRejected: 'rejected',
  insufficientSpotBalanceRejected: 'rejected',
  oracleRejected: 'rejected',
  perpMaxPositionRejected: 'rejected',
  tooManyOpenOrdersRejected: 'rejected',
} as const satisfies Record<OrderProcessingStatus, Order['status']>;

/**
 * Type guard to check if a status is an object (not a string literal like "waitingForFill")
 * The SDK returns status as a union of object types and string literals.
 *
 * @param status - The current status.
 * @returns The result of the operation.
 */
const isStatusObject = (status: unknown): status is Record<string, unknown> =>
  typeof status === 'object' && status !== null;

/**
 * Allocate an unmarked order identity, optionally checking for reuse within a batch.
 *
 * @param allocated - IDs already allocated for protection replacement or restoration.
 * @returns A unique client ID with the subscription layout and no fee flag.
 */
const createUnmarkedCloid = (allocated?: Set<string>): Hex => {
  const unmarkedFlags = 0;
  const flags = unmarkedFlags.toString(16).padStart(2, '0');
  const entropy = uuidv4()
    .replace(/-/gu, '')
    .slice(0, SUBSCRIPTION_CLOID_CONFIG.EntropyHexLength);
  const cloid: Hex = `0x${SUBSCRIPTION_CLOID_CONFIG.ProgramId}${flags}${entropy}`;
  if (allocated?.has(cloid)) {
    throw new Error('Duplicate TP/SL client order identity');
  }
  allocated?.add(cloid);
  return cloid;
};

type ScaleBulkOrderResponse = {
  status: 'ok';
  response: {
    type: 'order';
    data: { statuses: unknown[] };
  };
};

type ScaleBulkOrderStatus =
  | { kind: 'accepted'; state: 'resting'; orderId: string }
  | {
      kind: 'accepted';
      state: 'filled';
      orderId: string;
      averagePrice: string;
      filledSize: string;
    }
  | { kind: 'accepted'; state: 'waitingForFill' | 'waitingForTrigger' }
  | { kind: 'error'; error: string };

/**
 * Parse every status the HyperLiquid bulk order API can return for a Scale
 * rung. Unknown or malformed statuses are not exchange rejections.
 *
 * @param status - One status from a bulk order response.
 * @returns The classified status, or undefined when it is malformed.
 */
const parseScaleBulkOrderStatus = (
  status: unknown,
): ScaleBulkOrderStatus | undefined => {
  if (status === 'waitingForFill' || status === 'waitingForTrigger') {
    return { kind: 'accepted', state: status };
  }

  if (!isStatusObject(status) || Object.keys(status).length !== 1) {
    return undefined;
  }

  if (hasProperty(status, 'error')) {
    return typeof status.error === 'string'
      ? { kind: 'error', error: status.error }
      : undefined;
  }

  if (hasProperty(status, 'resting')) {
    const order = status.resting;
    if (
      isStatusObject(order) &&
      typeof order.oid === 'number' &&
      Number.isSafeInteger(order.oid) &&
      order.oid >= 0
    ) {
      return {
        kind: 'accepted',
        state: 'resting',
        orderId: order.oid.toString(),
      };
    }
  }

  if (hasProperty(status, 'filled')) {
    const order = status.filled;
    if (
      isStatusObject(order) &&
      typeof order.oid === 'number' &&
      Number.isSafeInteger(order.oid) &&
      order.oid >= 0 &&
      typeof order.avgPx === 'string' &&
      new BigNumber(order.avgPx).isFinite() &&
      new BigNumber(order.avgPx).gt(0) &&
      typeof order.totalSz === 'string' &&
      new BigNumber(order.totalSz).isFinite() &&
      new BigNumber(order.totalSz).gt(0)
    ) {
      return {
        kind: 'accepted',
        state: 'filled',
        orderId: order.oid.toString(),
        averagePrice: order.avgPx,
        filledSize: order.totalSz,
      };
    }
  }

  return undefined;
};

/**
 * Recover a structurally valid bulk order response that the pinned SDK wraps
 * in an `ApiRequestError`.
 *
 * @param error - The SDK error thrown by `ExchangeClient.order`.
 * @param expectedStatusCount - Number of Scale rungs submitted.
 * @returns The complete bulk order response, or undefined for any other error.
 */
const getScaleBulkOrderResponseFromError = (
  error: unknown,
  expectedStatusCount: number,
): ScaleBulkOrderResponse | undefined => {
  if (
    !(error instanceof HyperliquidError) ||
    error.name !== 'ApiRequestError' ||
    !hasProperty(error, 'response')
  ) {
    return undefined;
  }

  const result = error.response;
  if (!isStatusObject(result) || result.status !== 'ok') {
    return undefined;
  }

  const { response } = result;
  if (!isStatusObject(response) || response.type !== 'order') {
    return undefined;
  }

  const { data } = response;
  if (!isStatusObject(data)) {
    return undefined;
  }

  const { statuses } = data;
  if (!Array.isArray(statuses) || statuses.length !== expectedStatusCount) {
    return undefined;
  }

  return result as ScaleBulkOrderResponse;
};

/**
 * Read a complete cancel response from an SDK `ApiRequestError`.
 *
 * The SDK throws when any cancel entry is an error, including the benign
 * already-gone response that confirms an order is no longer live.
 *
 * @param error - Error thrown by an exchange cancel method.
 * @param expectedStatusCount - Number of cancel requests submitted.
 * @returns The per-request statuses, or undefined for another error shape.
 */
const getCancelStatusesFromError = (
  error: unknown,
  expectedStatusCount: number,
): unknown[] | undefined => {
  if (
    !(error instanceof HyperliquidError) ||
    error.name !== 'ApiRequestError' ||
    !hasProperty(error, 'response')
  ) {
    return undefined;
  }

  const result = error.response;
  if (!isStatusObject(result) || result.status !== 'ok') {
    return undefined;
  }
  const { response } = result;
  if (
    !isStatusObject(response) ||
    response.type !== 'cancel' ||
    !isStatusObject(response.data) ||
    !Array.isArray(response.data.statuses) ||
    response.data.statuses.length !== expectedStatusCount
  ) {
    return undefined;
  }

  return response.data.statuses;
};

// The address in HyperLiquid's "User or API Wallet 0x... does not exist."
const UNKNOWN_WALLET_ADDRESS_PATTERN = /user or api wallet (0x[0-9a-f]{40})/iu;

// The account in HyperLiquid's "Must deposit before performing actions.
// User: 0x...", which names the main account, not the signer.
const MUST_DEPOSIT_USER_PATTERN =
  /must deposit before performing actions\. user: (0x[0-9a-f]{40})/iu;

// Builder fee approval refusals the venue repeats whoever signs, such as a
// builder without funds: signing the approval again cannot help.
const BUILDER_FEE_REFUSALS = ['builder has insufficient balance'];

// An agent's L1 signature: the account and network it signed for.
type AgentSignature = {
  key: string;
  account: PerpsAgentAccount;
  agentAddress: Hex;
  // The provider lifecycle generation of the wallet that made it.
  generation?: number;
  // Whether the venue still lists the agent, asked at most once per
  // signature (see #findRevokedAgent).
  approvalCheck?: Promise<boolean>;
};

// What a wallet adapter, and so the exchange client signing through it, was
// created for: its network and provider lifecycle generation. It holds the
// agent signatures it made that the venue has not answered yet, keyed by
// getSignatureKey.
type WalletBinding = {
  isTestnet: boolean;
  generation: number;
  unansweredSignatures: Map<string, AgentSignature>;
};

/**
 * The venue answer an SDK error carries.
 *
 * @param error - The caught error.
 * @returns The answer, or undefined.
 */
function getVenueAnswer(error: unknown): unknown {
  return isStatusObject(error) && hasProperty(error, 'response')
    ? error.response
    : undefined;
}

/**
 * A rejection the venue reported in a status entry, carrying the answer it
 * came in, like the error the SDK throws.
 *
 * @param message - The status entry's error.
 * @param answer - The venue answer with the entry.
 * @returns The error.
 */
function createStatusError(message: string, answer: unknown): Error {
  return Object.assign(new Error(message), { response: answer });
}

/**
 * The key a signature is recognized by in an exchange request: its r value,
 * which the SDK sends as is.
 *
 * @param signature - The signature, or its r value.
 * @returns The key.
 */
function getSignatureKey(signature: string): string {
  return signature.slice(0, 66).toLowerCase();
}

/**
 * The venue's refusal of a builder fee approval that signing again cannot
 * fix.
 *
 * @param error - The approval error.
 * @returns The venue's message, or undefined for another error.
 */
function getBuilderFeeRefusal(error: unknown): string | undefined {
  const { message } = ensureError(error, 'HyperLiquidProvider.builderFee');
  const lower = message.toLowerCase();
  return BUILDER_FEE_REFUSALS.some((refusal) => lower.includes(refusal))
    ? message
    : undefined;
}

/**
 * Retryable child refusals other than a confirmed post-only would-cross
 * rejection, which retries without bound (see `isPostOnlyWouldCrossError`).
 * The would-cross venue phrase itself is owned by the error mappings in
 * `errorUtils.ts`; it must not be listed here too.
 */
const RETRYABLE_CHASE_PLACEMENT_MARKERS = ['price too far from oracle'];

const CHASE_ORDER_STATUS_RETRY_COUNT = 2;
const CHASE_ORDER_STATUS_RETRY_DELAY_MS = 100;
const CHASE_ORDER_STATUS_UNAVAILABLE = 'status_unavailable';

class ChaseOrderStatusUnavailableError extends Error {
  constructor() {
    super('Chase order status unavailable');
    this.name = 'ChaseOrderStatusUnavailableError';
  }
}

const isRetryableChasePlacementError = (error: unknown): boolean => {
  const message = ensureError(
    error,
    'HyperLiquidProvider.startChaseSession',
  ).message.toLowerCase();
  return RETRYABLE_CHASE_PLACEMENT_MARKERS.some((marker) =>
    message.includes(marker),
  );
};

/**
 * A confirmed post-only would-cross refusal: the venue answered the child
 * submission itself and rejected it outright, so nothing rested on that
 * attempt. This is the one refusal a chase may retry without bound: the
 * session stays active and the next eligible cycle reprices the unfilled
 * amount from the latest book. A network timeout is never a rejection.
 *
 * @param error - The caught submission failure.
 * @returns True when the venue confirmed the order would have matched.
 */
const isPostOnlyWouldCrossError = (error: unknown): boolean =>
  normalizeHyperLiquidError(error).errorCode ===
  PERPS_ERROR_CODES.ORDER_POST_ONLY_WOULD_CROSS;

/**
 * What happened to one order a cancel was asked to remove.
 *
 * `Cancelled` and `Gone` both mean nothing of it is resting, which is all a
 * caller asked for; only `Refused` leaves an order behind.
 */
const enum CancelChildOutcome {
  Cancelled = 'cancelled',
  Gone = 'gone',
  Refused = 'refused',
}

const enum HyperLiquidTwapLifecycleStatus {
  Activated = 'activated',
  Failed = 'error',
  Finished = 'finished',
  Stopped = 'stopped',
  Terminated = 'terminated',
  WaitingForTrigger = 'waitingForTrigger',
}

const enum PerpsTwapLifecycleStatus {
  Active = 'active',
  Canceled = 'canceled',
  Completed = 'completed',
  CompletedUnderfilled = 'completed_underfilled',
  Failed = 'failed',
}

type SdkHyperLiquidTwapHistoryEntry = Awaited<
  ReturnType<InfoClient['twapHistory']>
>[number];

type HyperLiquidTwapNonFailureLifecycleStatus =
  | `${HyperLiquidTwapLifecycleStatus.Activated}`
  | `${HyperLiquidTwapLifecycleStatus.Finished}`
  | `${HyperLiquidTwapLifecycleStatus.Stopped}`
  | `${HyperLiquidTwapLifecycleStatus.Terminated}`
  | `${HyperLiquidTwapLifecycleStatus.WaitingForTrigger}`;

type HyperLiquidTwapFailureLifecycleStatus =
  `${HyperLiquidTwapLifecycleStatus.Failed}`;

type HyperLiquidTwapHistoryEntry = Omit<
  SdkHyperLiquidTwapHistoryEntry,
  'status'
> & {
  status:
    | {
        status: HyperLiquidTwapNonFailureLifecycleStatus;
      }
    | {
        status: HyperLiquidTwapFailureLifecycleStatus;
        description: string;
      };
};

type HyperLiquidTwapSliceFillEntry = Awaited<
  ReturnType<InfoClient['userTwapSliceFills']>
>[number];

type ExchangeCancelRequest = { a: number; o: number };

type ExchangeCancelByCloidRequest = { asset: number; cloid: Hex };

type CancelOrderBatchOutcome = {
  remainingOrderIds: number[];
  cancelledOrderIds: number[];
  responseComplete: boolean;
  // KEYRING_LOCKED when the signer could not sign the request. The venue
  // reports it per entry, so entries it did cancel still count as cancelled.
  signerFailure?: Error;
};

type OrderPlacementOutcome = {
  orderId: string;
  state: 'resting' | 'filled';
};

type TpslOrderPlacementOutcome = {
  orderId?: string;
  state: 'resting' | 'filled' | 'waitingForTrigger' | 'rejected' | 'unknown';
};

type RestorableTpslOrder = {
  orderId: number;
  order: SDKOrderParams;
  chargesMetamaskBuilderFee: boolean;
};

type TpslProtectionRestorationOutcome = {
  restoredOrderIds: string[];
  success: boolean;
};

/** Restricts a TP/SL write to one leg and chooses how that leg fills. */
type PositionTpslLegScope = {
  leg: PositionTPSLLeg;
  limitPrice?: string;
  maxSlippageBps?: number;
};

type BuilderFeeSetupContext = {
  network: 'testnet' | 'mainnet';
  userAddress: string;
  builderAddress: string;
};

type AccountSupportContext = {
  lifecycleGeneration: number;
  network: 'testnet' | 'mainnet';
  userAddress: string;
};

type TradingActionContext = {
  accountContext: AccountSupportContext;
  builderFeeSetupContext?: BuilderFeeSetupContext;
};

type BuilderFeeTradingActionContext = TradingActionContext & {
  builderFeeSetupContext: BuilderFeeSetupContext;
};

/**
 * Classify one entry of a cancel response.
 *
 * @param status - A single status from the exchange's cancel response.
 * @returns Whether the order was cancelled, was already gone, or still rests.
 */
const classifyCancelStatus = (status: unknown): CancelChildOutcome => {
  if (status === 'success') {
    return CancelChildOutcome.Cancelled;
  }

  const message =
    isStatusObject(status) && typeof status.error === 'string'
      ? status.error
      : '';

  return normalizeHyperLiquidError(message).errorCode ===
    PERPS_ERROR_CODES.ORDER_NO_LONGER_OPEN
    ? CancelChildOutcome.Gone
    : CancelChildOutcome.Refused;
};

/**
 * Read the best price on one side of the book, discounting the chase's own
 * order.
 *
 * A chase rests one tick inside the spread, so its own order *is* the best
 * price on its side. Reading the raw book would therefore see the chase's own
 * quote every tick, conclude the touch has not moved, and never re-price —
 * masking exactly the adverse moves the strategy exists to follow. Levels this
 * provider occupies are netted down by what it holds there, and are skipped
 * entirely when nothing else is left on them.
 *
 * "Own" means *every* chase this provider is running on that side, not just the
 * one asking. Two chases on the same side each netting only themselves would
 * read the other as the external touch and improve on it, then improve on the
 * improvement — walking each other toward the opposite side of an unchanged
 * market.
 *
 * The sizes must be what the orders still have resting, not what they were
 * placed for: an order netted at its original size subtracts more than it
 * occupies, which can hide external liquidity sharing the level.
 *
 * Prices are matched by value, not text: an order submitted at "74676" sits on
 * the level the book prints as "74676.0".
 *
 * @param levels - One side of the book, best-first.
 * @param ownByPrice - This provider's own resting size at each numeric price.
 * @returns The best price other participants are showing, or null.
 */
const readBestExternalPrice = (
  levels: { px: string; sz: string }[] | undefined,
  ownByPrice: Map<number, number>,
): number | null => {
  for (const level of levels ?? []) {
    const price = parseFloat(level.px);
    if (!Number.isFinite(price) || price <= 0) {
      continue;
    }

    const size = parseFloat(level.sz) - (ownByPrice.get(price) ?? 0);
    if (size > 0) {
      return price;
    }
  }

  return null;
};

/**
 * Narrow order params down to their strategy fields.
 *
 * Both validation entry points forward exactly this group, so a field added to
 * `StrategyOrderValidationParams` reaches both of them or neither.
 *
 * @param params - Order parameters.
 * @returns The strategy fields, as validation takes them.
 */
const pickStrategyParams = (
  params: OrderParams,
): StrategyOrderValidationParams => ({
  twapDuration: params.twapDuration,
  twapRandomize: params.twapRandomize,
  scaleMinPrice: params.scaleMinPrice,
  scaleMaxPrice: params.scaleMaxPrice,
  scaleNumOrders: params.scaleNumOrders,
  scaleSkew: params.scaleSkew,
  chaseIntervalMs: params.chaseIntervalMs,
  chaseMaxDurationMs: params.chaseMaxDurationMs,
  chaseMaxRepricings: params.chaseMaxRepricings,
  chaseMaxDistanceBps: params.chaseMaxDistanceBps,
});

/**
 * Check a strategy placement's notional against the minimum the venue will
 * actually apply to it.
 *
 * The per-order minimum is charged against each order the venue receives, and a
 * strategy placement does not send one order:
 *
 * A `twap` is a single instruction the venue slices itself, so it is bounded by
 * the venue's own documented minimum for a TWAP rather than by the per-order
 * minimum that `validateOrder` has already applied.
 *
 * `scale` is deliberately absent. Its rungs are the orders the venue charges
 * the minimum against, and their sizes come from flooring onto the asset's size
 * grid with the remainder landing on the first rung — none of which is knowable
 * without `szDecimals`, which this check does not have. Every approximation
 * available here is unsound in one direction or the other, and the one that was
 * here rejected ladders whose submitted rungs all cleared the minimum.
 * `#buildScaleLadder` applies the exact per-rung check against the real grid
 * sizes, and it runs before anything is signed, so nothing is lost by leaving
 * the question to it.
 *
 * `chase` is absent too: it rests one order at a time, so the per-order minimum
 * the caller has already been checked against is the right bound.
 *
 * @param params - Notional parameters.
 * @param params.orderType - The order placement type.
 * @param params.orderValueUSD - Total notional of the placement, in USD.
 * @returns Validation result with isValid flag and optional error message.
 */
const validateStrategyNotional = (params: {
  orderType?: OrderType;
  orderValueUSD: number;
}): { isValid: boolean; error?: string } => {
  const { orderType, orderValueUSD } = params;

  if (orderType === 'twap') {
    return orderValueUSD < HYPERLIQUID_TWAP_LIMITS.MinNotionalUsd
      ? {
          isValid: false,
          error: PERPS_ERROR_CODES.ORDER_TWAP_NOTIONAL_TOO_SMALL,
        }
      : { isValid: true };
  }

  return { isValid: true };
};

// Helper method parameter interfaces (module-level for class-dependent methods only)
type GetAssetInfoParams = {
  symbol: string;
  dexName: string | null;
};

type DexFetchFailureStep = 'metaAndAssetCtxs' | 'allMids';

type DexFetchResult = {
  dex: string | null;
  meta: MetaResponse | null;
  assetCtxs: PerpsAssetCtx[];
  allMids: Record<string, string>;
  success: boolean;
  failedStep?: DexFetchFailureStep;
  errorMessage?: string;
};

type DexQueryResult<TResult> = {
  dex: string | null;
  data: TResult;
};

type DexQueryResponse<TResult> = {
  results: DexQueryResult<TResult>[];
  failedDexs: { dex: string | null; error: Error }[];
};

type CachedMarketDataSnapshot = {
  data: PerpsMarketData[];
  timestamp: number;
  contributingDexs: string[];
  failedDexs: string[];
};

type GetAssetInfoResult = {
  assetInfo: MetaResponse['universe'][number];
  currentPrice: number;
  meta: MetaResponse;
};

type PrepareAssetForTradingParams = {
  symbol: string;
  assetId: number;
  leverage?: number;
  marginMode?: OrderParams['marginMode'];
  accountContext: AccountSupportContext;
};

type Hip3TransferInfo = {
  amount: number;
  sourceDex: string;
};

/** Why a Cross estimate is unavailable. */
type CrossLiquidationUnavailable = Extract<
  CrossLiquidationEstimate,
  { status: 'unavailable' }
>;

const crossLiquidationUnavailable = (
  reason: CrossLiquidationUnavailable['reason'],
): CrossLiquidationUnavailable => ({ status: 'unavailable', reason });

/** Cross inputs for an order, from the live streams or a venue read. */
type CrossMarginContext = {
  status: 'ok';
  summary: CrossMarginSummary | undefined;
  spotCollateral: string | undefined;
  /** The account's open position in the market, if any. */
  position: Position | undefined;
  /** Standard HIP-3 DEX only: the DEX's withdrawable balance. */
  withdrawable?: number;
};

type Hip3TransferContext = {
  accountContext: AccountSupportContext;
  dexName: string;
  transferInfo: Hip3TransferInfo;
};

type TwapOrderScope = {
  network: 'testnet' | 'mainnet';
  userAddress: string;
  orderId: string;
};

type TwapAccountScope = Pick<TwapOrderScope, 'network' | 'userAddress'>;

type TrackedTwapOrder = {
  symbol: string;
  hip3Transfer?: Hip3TransferContext;
  rebalancePromise?: Promise<boolean>;
};

type ChaseTerminalStatus =
  | typeof CHASE_ORDER_STATUS.Filled
  | typeof CHASE_ORDER_STATUS.Canceled
  | typeof CHASE_ORDER_STATUS.Failed;

type ChaseOrderRemainder = {
  remainingSize: string | null;
  terminalStatus: ChaseTerminalStatus | null;
};

/**
 * @param status - Venue lifecycle state.
 * @param remaining - Size still unfilled.
 * @returns The terminal status (if known) and unfilled size.
 */
function getChaseRemainder(
  status: OrderProcessingStatus,
  remaining: string,
): ChaseOrderRemainder {
  const remainingSize = parseFloat(remaining) > 0 ? remaining : null;
  switch (status) {
    case 'open':
    case 'triggered':
      return { remainingSize, terminalStatus: null };
    case 'filled':
      return {
        remainingSize: null,
        terminalStatus: CHASE_ORDER_STATUS.Filled,
      };
    case 'canceled':
      return remainingSize === null
        ? {
            remainingSize: null,
            terminalStatus: CHASE_ORDER_STATUS.Filled,
          }
        : {
            remainingSize,
            terminalStatus: CHASE_ORDER_STATUS.Canceled,
          };
    default:
      return {
        remainingSize,
        terminalStatus: CHASE_ORDER_STATUS.Failed,
      };
  }
}

type ChaseTerminalResolution = {
  remainingSize: string | null;
  status: ChaseTerminalStatus;
};

type ChaseRestingOrder = {
  orderId: string;
  /** Numeric, so it matches the book level whichever way that prints it. */
  price: number;
  size: string;
};

type OrderCapabilitiesMarketCacheEntry = Readonly<{
  markets: MarketInfo[];
  freshAt: number;
}>;

type AdaptTwapOrderParams = {
  historyEntry: HyperLiquidTwapHistoryEntry;
  sliceFills: HyperLiquidTwapSliceFillEntry[];
  now: number;
};

type ChaseOrderMaxDistanceReachedHandler = (
  event: ChaseOrderMaxDistanceReached,
) => void;

type WaitingChaseSettledHandler = (event: WaitingChaseSettled) => void;

type HyperLiquidProviderOptions = {
  isTestnet?: boolean;
  // The controller can replace this provider without mutating its client mode.
  getCurrentIsTestnet?: () => boolean;
  hip3Enabled?: boolean;
  allowlistMarkets?: string[];
  blocklistMarkets?: string[];
  priceDeviationLimit?: number;
  useUnifiedAccount?: boolean;
  platformDependencies: PerpsPlatformDependencies;
  messenger: PerpsControllerMessengerBase;
  initialAssetMapping?: [string, number][];
  builderAddressTestnet?: string;
  builderAddressMainnet?: string;
  subscriptionBuilderAddressTestnet?: string;
  subscriptionBuilderAddressMainnet?: string;
  onChaseOrderMaxDistanceReached?: ChaseOrderMaxDistanceReachedHandler;
  /**
   * Called once when a waiting Chase first rests, ends without resting, or
   * is discarded during teardown before its submission can be confirmed.
   */
  onWaitingChaseSettled?: WaitingChaseSettledHandler;
  getAgentSigner?: HyperLiquidCredentials['getAgentSigner'];
  // Whether an account can sign with an agent at all; without it, any
  // `getAgentSigner` counts as one.
  hasAgentSource?: (account: PerpsAgentAccount) => boolean;
  // Told when the venue rejects a resolved agent (revoked or expired).
  onAgentRejected?: HyperLiquidCredentials['onAgentRejected'];
};

/** One `subscribeToTradingAgentValidity` reader. */
type AgentValiditySubscriber = {
  /** The account and agent of the last read, once known. */
  account?: PerpsAgentAccount;
  agentAddress?: Hex;
  /** Read the validity again. */
  refresh: () => void;
  /** Report a venue rejection of the agent. */
  reject: (agentAddress: Hex) => void;
};

type HandleHip3PreOrderParams = {
  accountContext: AccountSupportContext;
  dexName: string;
  symbol: string;
  orderPrice: number;
  positionSize: number;
  leverage: number;
  isBuy: boolean;
  maxLeverage: number;
};

type HandleHip3PreOrderResult = {
  transferInfo: Hip3TransferInfo | null;
};

type LeverageWriteLedger = {
  totalStarts: number;
  startsBySetting: Map<string, number>;
};

type InFlightLeverageWrite = {
  promise: Promise<void>;
  settingKey: string;
  hadConflictingOverlap: boolean;
};

type OrderLeverageGuard = {
  symbol: string;
  assetId: number;
  leverage: number;
  marginMode: MarginMode;
  accountContext: AccountSupportContext;
  otherSettingWriteCount: number;
  appliedLocally: boolean;
  isStillValidSync: () => boolean;
};

/**
 * Internal signal thrown at the transport dispatch boundary when an order's
 * leverage guard is invalidated before `transport.request`. Refusing dispatch
 * releases the SDK's per-wallet execution semaphore so the caller can safely
 * send `updateLeverage` and re-sign the order outside the lock.
 */
class OrderLeverageInvalidatedError extends Error {
  constructor(symbol: string) {
    super(`Order leverage invalidated before order dispatch for ${symbol}`);
    this.name = 'OrderLeverageInvalidatedError';
  }
}

type SubmitOrderWithRollbackParams = {
  orders: SDKOrderParams[];
  grouping: 'na' | 'normalTpsl' | 'positionTpsl';
  isHip3Order: boolean;
  dexName: string | null;
  transferInfo: Hip3TransferInfo | null;
  symbol: string;
  assetId: number;
  chargesMetamaskBuilderFee: boolean;
  accountContext: AccountSupportContext;
  builderFeeSetupContext?: BuilderFeeSetupContext;
  leverageGuard?: OrderLeverageGuard;
};

type BuilderOrderContext = { b: string; f: number };

type HandleOrderErrorParams = {
  error: unknown;
  symbol: string;
  orderType: OrderType;
  isBuy: boolean;
  reportFailure: boolean;
};

type GetOrFetchPriceParams = {
  symbol: string;
  dexName: string | null;
};

/**
 * What every strategy placement needs before it can talk to the exchange.
 *
 * The single-order path derives the same values inline; strategy placements
 * share them through `#prepareStrategyPlacement` so the three of them cannot
 * drift apart on validation, readiness, or leverage.
 */
type StrategyPlacementContext = {
  accountContext: AccountSupportContext;
  assetId: number;
  szDecimals: number;
  formattedSize: string;
  builder?: BuilderOrderContext;
  dexName: string | null;
  network: 'testnet' | 'mainnet';
  transferInfo: Hip3TransferInfo | null;
  userAddress: string;
  /** The validated ladder a scale placement submits; absent for other types. */
  ladder?: ScaleLadder;
  /** Leverage guard from `#prepareAssetForTrading`, re-verified at dispatch. */
  leverageGuard?: OrderLeverageGuard;
};

/**
 * A scale placement's rungs, exactly as they will be submitted.
 *
 * Built and checked before anything is signed, so the sizes and prices the
 * venue sees are the ones the minimums were applied to.
 */
type ScaleLadder = {
  prices: string[];
  sizes: string[];
};

type ScaleOrderIdentity = {
  groupId: string;
  clientOrderIds: Hex[];
};

/**
 * A scale ladder's children, held so the group can be cancelled as one.
 *
 * The group can be rebuilt from open orders because each rung carries the
 * same recoverable group identity in its venue client-order ID.
 */
type ScaleOrderGroup = {
  symbol: string;
  orderIds: string[];
  clientOrderIds: Hex[];
};

/**
 * Create one recoverable identity for a Scale ladder and one venue CLOID per
 * rung. HyperLiquid requires every CLOID to be unique, so the last byte holds
 * the rung index while the preceding 15 bytes identify the shared group.
 *
 * The byte right after the Scale marker is reserved for the subscription flag
 * byte and is always zeroed here. Random entropy in that position would set the
 * `fee_reduction_applied` bit roughly half the time, so an unmarked ladder would
 * decode downstream as a waived one.
 *
 * @param count - Number of ladder rungs.
 * @returns The public group handle and venue client order IDs.
 */
const createScaleOrderIdentity = (count: number): ScaleOrderIdentity => {
  const groupKey = `${HYPERLIQUID_SCALE_CLOID_MARKER}00${uuidv4()
    .replace(/-/gu, '')
    .slice(0, 20)}`;
  const clientOrderIds = Array.from({ length: count }, (_, index) => {
    const clientOrderId: Hex = `0x${groupKey}${index
      .toString(16)
      .padStart(2, '0')}`;
    if (!isHexString(clientOrderId)) {
      throw new Error('Failed to create Scale client order ID');
    }
    return clientOrderId;
  });
  return { groupId: `scale:${groupKey}`, clientOrderIds };
};

/**
 * Key for the account and network a chase belongs to.
 *
 * @param context - Account context the chase was placed under.
 * @returns The scope key.
 */
const getChaseScope = (
  context: Pick<AccountSupportContext, 'network' | 'userAddress'>,
): string => `${context.network}:${context.userAddress.toLowerCase()}`;

/** An account's fees as the venue answers. */
type UserFeesResponse = Awaited<ReturnType<InfoClient['userFees']>>;

/**
 * Delay before another read of a chase that could not be settled.
 *
 * @param followUps - Follow-ups so far.
 * @returns The delay in milliseconds.
 */
const getChaseFollowUpDelay = (followUps: number): number =>
  Math.min(
    STREAM_RETRY_CONFIG.BaseDelayMs * 2 ** followUps,
    STREAM_RETRY_CONFIG.MaxDelayMs,
  );

/**
 * A running chase: the order currently resting, and the loop re-pricing it.
 */
type ChaseSession = {
  accountContext: AccountSupportContext;
  symbol: string;
  assetId: number;
  isBuy: boolean;
  szDecimals: number;
  reduceOnly: boolean;
  /** Exchange ID of the order resting right now, or null once it is gone. */
  orderId: string | null;
  /** Previous child ID while a replacement is between cancel and rest. */
  replacingOrderId: string | null;
  /**
   * Last child ID the caller saw while a refused replacement has not rested,
   * so cancelling that ID still reaches this chase (and releases its handle if
   * the chase has ended). Cleared once a replacement rests.
   */
  retryingOrderId: string | null;
  /**
   * Size the order resting right now was placed for.
   *
   * Shrinks as the chase re-prices: a child that partially filled before it was
   * cancelled leaves less to chase, and re-placing the original size would
   * execute more than the caller asked for.
   */
  size: string;
  originalSize: string;
  /**
   * Settles when an in-flight replacement has finished resting (or failed).
   * Null while no placement is in flight.
   *
   * `orderId` is null throughout placement. A first-rest watch must wait
   * for the venue response before reporting that a stopped session never rested.
   */
  pendingReplacement: Promise<void> | null;
  /** Price the resting order sits at. */
  restingPrice: string;
  arrivalPrice: string;
  startedAt: number;
  maxDistanceBps?: number;
  intervalMs: number;
  /** Last live remainder refresh used by client-facing snapshots. */
  lastSnapshotSizeRefreshAt: number;
  /** The venue pushed a change of the resting child since that refresh. */
  isRemainderStale?: boolean;
  /** Child the last refresh read; another one has not been read yet. */
  refreshedOrderId?: string;
  /**
   * Builder fee this chase was quoted at, in tenths of a basis point.
   *
   * Captured when the session starts because the rewards discount it reflects
   * is set around the caller's `placeOrder` and cleared as soon as that returns.
   * A chase returns immediately, so every replacement runs after the clear and
   * would otherwise be re-quoted at the undiscounted maximum.
   */
  builder?: BuilderOrderContext;
  /**
   * Whether this chase's orders carry the subscription cloid marking.
   *
   * Captured with {@link builder} and for the same reason: the fee resolution
   * that decides it is live only around the caller's `placeOrder`, and a chase
   * returns immediately, so every replacement runs after it is cleared. Without
   * this a replacement would pay the discounted fee the session captured while
   * shipping an unmarked cloid, and the fill could not be attributed.
   */
  marksSubscriptionCloid?: boolean;
  /** Manual HIP-3 collateral retained while this session has venue exposure. */
  hip3Transfer?: Hip3TransferContext;
  /** Coalesces concurrent terminal cleanup reads for this session. */
  hip3RebalancePromise?: Promise<boolean>;
  /** Remove a canceled session once deferred collateral cleanup succeeds. */
  removeAfterRebalance?: boolean;
  /**
   * Child the venue reported gone on cancel whose ending could not be read.
   * A later read asks the venue again; until then the status stays unchanged.
   */
  unresolvedOrderId?: string;
  /** Exact signed identity of a submission that may have landed without an acknowledgement. */
  unresolvedSubmission?: { cloid: string; price: string };
  /** Reads so far that left something of this session to settle. */
  followUps?: number;
  /** When the next such read may run. */
  nextFollowUpAt?: number;
  /** Absolute deadline, as a `Date.now()` stamp. */
  deadline: number;
  maxRepricings: number;
  repricings: number;
  /** Replacements the venue refused in a row since one last rested. */
  replacementRefusals: number;
  /**
   * True while a refused replacement waits for the next tick: nothing rests,
   * but the chase is still running.
   */
  replacementRetryDue: boolean;
  /**
   * True while the session's first child has never rested: confirmed
   * would-cross refusals of the initial placement left it waiting for its
   * next tick, which rests the full approved size. Cleared once a child
   * rests, so that first rest is not counted as a repricing.
   */
  pendingInitialPlacement: boolean;
  /** True once the session's settle push has been sent, whatever it said. */
  settledReported: boolean;
  /** Why this session stopped without a resting child, when the status alone
   * would read as one that kept a child on the book. */
  stopReason?: ChaseOrderStatus;
  /** Cleared when the session stops; null while no tick is pending. */
  timer: ReturnType<typeof setTimeout> | null;
  /** False once the chase has stopped re-pricing, whatever the reason. */
  active: boolean;
  status: ChaseOrderStatus;
};

/**
 * Collect the order IDs of every TP/SL child carried by a parent order.
 *
 * HyperLiquid lists `normalTpsl` children both nested under their parent and as
 * top-level entries in `frontendOpenOrders`. Those children protect the pending
 * parent order rather than the position, so callers use this set to exclude them.
 *
 * @param orders - Raw frontend open orders for the account.
 * @returns The set of child order IDs.
 */
function collectChildOrderIds(orders: FrontendOrder[]): Set<number> {
  const childOrderIds = new Set<number>();

  orders.forEach((order) => {
    order.children?.forEach((child) => {
      childOrderIds.add(child.oid);
    });
  });

  return childOrderIds;
}

/**
 * Group orders by market, so a per-position pass does not rescan every order.
 *
 * @param orders - Raw frontend open orders across all DEXs.
 * @returns Orders keyed by market symbol.
 */
function groupOrdersBySymbol(
  orders: FrontendOrder[],
): Map<string, FrontendOrder[]> {
  const bySymbol = new Map<string, FrontendOrder[]>();

  orders.forEach((order) => {
    const existing = bySymbol.get(order.coin);
    if (existing) {
      existing.push(order);
    } else {
      bySymbol.set(order.coin, [order]);
    }
  });

  return bySymbol;
}

/**
 * Build the trigger-order view of a position: position-bound TP/SL plus
 * standalone (partial) reduce-only triggers on the same market, de-duplicated by
 * order ID and excluding children of pending parent orders.
 *
 * @param params - Collection parameters.
 * @param params.orders - Raw frontend open orders across all DEXs.
 * @param params.position - Position the triggers are attached to.
 * @param params.childOrderIds - Order IDs that belong to a pending parent order.
 * @returns The take profit and stop loss trigger orders for the position.
 */
function collectPositionTriggerOrders(params: {
  orders: FrontendOrder[];
  position: Position;
  childOrderIds: Set<number>;
}): {
  takeProfitOrders: PositionTriggerOrder[];
  stopLossOrders: PositionTriggerOrder[];
  takeProfitPrice?: string;
  stopLossPrice?: string;
} {
  const { orders, position, childOrderIds } = params;

  const byOrderId = new Map<string, PositionTriggerOrder>();
  let takeProfitPrice: string | undefined;
  let stopLossPrice: string | undefined;

  orders.forEach((rawOrder) => {
    if (
      rawOrder.isTrigger &&
      rawOrder.reduceOnly &&
      rawOrder.isPositionTpsl === Boolean(TP_SL_CONFIG.UsePositionBoundTpsl)
    ) {
      if (rawOrder.orderType.includes('Take Profit')) {
        takeProfitPrice = rawOrder.triggerPx;
      } else if (rawOrder.orderType.includes('Stop')) {
        stopLossPrice = rawOrder.triggerPx;
      }
    }

    rawOrder.children?.forEach((childOrder) => {
      if (
        !childOrder.isTrigger ||
        !childOrder.reduceOnly ||
        childOrder.isPositionTpsl !== Boolean(TP_SL_CONFIG.UsePositionBoundTpsl)
      ) {
        return;
      }
      if (childOrder.orderType.includes('Take Profit')) {
        takeProfitPrice = childOrder.triggerPx;
      } else if (childOrder.orderType.includes('Stop')) {
        stopLossPrice = childOrder.triggerPx;
      }
    });

    if (
      rawOrder.coin !== position.symbol ||
      !rawOrder.isTrigger ||
      !rawOrder.reduceOnly ||
      childOrderIds.has(rawOrder.oid)
    ) {
      return;
    }

    const triggerOrder = adaptPositionTriggerOrderFromSDK({
      rawOrder,
      positionSize: position.size,
      entryPrice: position.entryPrice,
    });

    if (triggerOrder && !byOrderId.has(triggerOrder.orderId)) {
      byOrderId.set(triggerOrder.orderId, triggerOrder);
    }
  });

  const triggerOrders = Array.from(byOrderId.values());
  const takeProfitOrders = triggerOrders.filter(
    (order) => order.direction === 'take_profit',
  );
  const stopLossOrders = triggerOrders.filter(
    (order) => order.direction !== 'take_profit',
  );

  const takeProfitSummaryPrice = resolvePositionTriggerSummaryPrice({
    triggerOrders: takeProfitOrders,
    scannedPrice: takeProfitPrice,
  });
  const stopLossSummaryPrice = resolvePositionTriggerSummaryPrice({
    triggerOrders: stopLossOrders,
    scannedPrice: stopLossPrice,
  });

  return {
    takeProfitOrders,
    stopLossOrders,
    ...(takeProfitSummaryPrice && { takeProfitPrice: takeProfitSummaryPrice }),
    ...(stopLossSummaryPrice && { stopLossPrice: stopLossSummaryPrice }),
  };
}

type HyperLiquidOrderFeeContext =
  | Readonly<OrderParams>
  | Readonly<FeeCalculationParams>;

type HyperLiquidOrderFeePolicy = Readonly<{
  chargesMetamaskBuilderFee: boolean;
}>;

const MAX_API_FEE_RATE = 1;
const MAX_API_FEE_DISCOUNT = 1;

/**
 * Fee applicability by canonical order type.
 *
 * The configuration type makes this map exhaustive, so a new order type cannot
 * inherit a builder-fee policy accidentally. HyperLiquid's dedicated TWAP
 * action has no builder field. Every other standalone placement uses an order
 * action that can carry one builder context. This policy is deliberately not a
 * constructor or order input. A future backend policy must be resolved inside
 * the provider from its trusted source rather than accepted from a client.
 */
const HYPERLIQUID_ORDER_FEE_CONFIG = {
  market: { chargesMetamaskBuilderFee: true },
  limit: { chargesMetamaskBuilderFee: true },
  stop_market: { chargesMetamaskBuilderFee: true },
  stop_limit: { chargesMetamaskBuilderFee: true },
  take_profit_market: { chargesMetamaskBuilderFee: true },
  take_profit_limit: { chargesMetamaskBuilderFee: true },
  twap: { chargesMetamaskBuilderFee: false },
  scale: { chargesMetamaskBuilderFee: true },
  chase: { chargesMetamaskBuilderFee: true },
} satisfies Record<OrderType, HyperLiquidOrderFeePolicy>;

const MILLISECONDS_PER_MINUTE = 60_000;
const MILLISECONDS_PER_SECOND = 1_000;

/**
 * How long #ensureReady waits before running the unified-account setup again
 * after its lookup failed on the WebSocket transport. A socket that exhausted
 * its reconnect budget rejects every request until reconnect() or reinit, so
 * retrying on every #ensureReady entry only repeats the same failure.
 */
const UNIFIED_ACCOUNT_TRANSPORT_RETRY_COOLDOWN_MS = MILLISECONDS_PER_MINUTE;

/**
 * Fixed messages the SDK gives a `WebSocketRequestError` raised on the client
 * side of the socket. Error frames the server sends back for a request carry
 * the server's own text instead.
 */
const WEBSOCKET_CLIENT_FAILURE_MESSAGES = [
  'WebSocket connection permanently terminated',
  'WebSocket connection closed',
  'Request timed out after',
  'Request aborted',
  'Unknown error while making a WebSocket request',
];

/**
 * Whether the WebSocket transport, rather than the venue or the signer, failed
 * the request. The SDK raises `WebSocketRequestError` for client-side failures
 * (closed or terminated socket, timeout, abort), usually with the cause
 * attached, e.g. the `ReconnectingWebSocketError` (`RECONNECTION_LIMIT`,
 * `TERMINATED_BY_USER`) behind a terminated socket. It also uses
 * `WebSocketRequestError` for error frames the server sends back; those are
 * the venue's answer, have no cause and keep the server's text, so they are
 * not transport errors. The fixed messages cover client-side failures that
 * have no cause, including on engines that ignore `Error` `cause`.
 * `HyperLiquidSubscriptionService` keeps its own check for the same SDK errors
 * on the subscription paths.
 *
 * @param error - The caught error.
 * @returns True when the error, or one in its cause chain, is a WebSocket
 * transport error.
 */
const isWebSocketTransportError = (error: unknown): boolean =>
  hasErrorInCauseChain(
    error,
    (current) =>
      current.name === 'ReconnectingWebSocketError' ||
      (current.name === 'WebSocketRequestError' &&
        (current.cause !== undefined ||
          WEBSOCKET_CLIENT_FAILURE_MESSAGES.some((message) =>
            current.message.startsWith(message),
          ))),
  );

/**
 * Normalize the TWAP history timestamp documented in seconds while tolerating
 * an already-millisecond value from a future SDK response.
 *
 * @param timestamp - Venue timestamp in seconds or milliseconds.
 * @returns Timestamp in milliseconds.
 */
const normalizeTwapHistoryTimestamp = (timestamp: number): number =>
  timestamp < 1_000_000_000_000
    ? timestamp * MILLISECONDS_PER_SECOND
    : timestamp;

const getTwapOrderScopeKey = (params: TwapOrderScope): string =>
  `${params.network}:${params.userAddress.toLowerCase()}:${params.orderId}`;

const resolveTwapOrderStatus = (
  historyEntry: HyperLiquidTwapHistoryEntry,
  executedSize: BigNumber,
  totalSize: BigNumber,
): TwapOrderStatus => {
  switch (historyEntry.status.status) {
    case HyperLiquidTwapLifecycleStatus.Activated:
    case HyperLiquidTwapLifecycleStatus.WaitingForTrigger:
      return PerpsTwapLifecycleStatus.Active;
    case HyperLiquidTwapLifecycleStatus.Finished:
      return executedSize.isLessThan(totalSize)
        ? PerpsTwapLifecycleStatus.CompletedUnderfilled
        : PerpsTwapLifecycleStatus.Completed;
    case HyperLiquidTwapLifecycleStatus.Terminated:
    case HyperLiquidTwapLifecycleStatus.Stopped:
      return PerpsTwapLifecycleStatus.Canceled;
    case HyperLiquidTwapLifecycleStatus.Failed:
      return PerpsTwapLifecycleStatus.Failed;
    default:
      // A new venue status is not proof that a schedule stopped. Keep it
      // non-terminal so collateral cannot be reclaimed from a live TWAP.
      return PerpsTwapLifecycleStatus.Active;
  }
};

/**
 * Whether a venue TWAP history entry can be read as a schedule: a safe,
 * non-negative `twapId` and finite sizes, notional and times. The stream
 * cache (`#adaptTwapOrder`) and the REST lock read both drop the rest, so
 * they agree on which schedules exist.
 *
 * @param entry - One venue TWAP history entry.
 * @returns True when the entry identifies a readable schedule.
 */
const isReadableTwapHistoryEntry = (
  entry: HyperLiquidTwapHistoryEntry,
): entry is HyperLiquidTwapHistoryEntry & { twapId: number } => {
  const { state, twapId } = entry;
  return (
    twapId !== undefined &&
    Number.isSafeInteger(twapId) &&
    twapId >= 0 &&
    new BigNumber(state.sz).isFinite() &&
    new BigNumber(state.executedSz).isFinite() &&
    new BigNumber(state.executedNtl).isFinite() &&
    Number.isFinite(state.timestamp) &&
    Number.isFinite(entry.time) &&
    Number.isFinite(state.minutes)
  );
};

/**
 * Whether a raw `twapHistory` read shows a live schedule on a market. The
 * latest entry per schedule decides; waiting and unknown venue states count
 * as live. Native TWAP schedules are absent from frontendOpenOrders before a
 * slice rests or fills, so the history is the only REST source for them.
 *
 * @param history - The venue's TWAP history for one wallet.
 * @param symbol - Market symbol, including its DEX route when applicable.
 * @returns True when a schedule on that market has not terminated.
 */
const hasActiveTwapInHistory = (
  history: HyperLiquidTwapHistoryEntry[],
  symbol: string,
): boolean => {
  const latestTwaps = new Map<
    HyperLiquidTwapHistoryEntry['twapId'],
    HyperLiquidTwapHistoryEntry
  >();
  for (const entry of history) {
    if (entry.state.coin !== symbol || !isReadableTwapHistoryEntry(entry)) {
      continue;
    }
    const previous = latestTwaps.get(entry.twapId);
    if (
      !previous ||
      normalizeTwapHistoryTimestamp(entry.time) >=
        normalizeTwapHistoryTimestamp(previous.time)
    ) {
      latestTwaps.set(entry.twapId, entry);
    }
  }
  return [...latestTwaps.values()].some(
    (entry) =>
      resolveTwapOrderStatus(
        entry,
        new BigNumber(entry.state.executedSz),
        new BigNumber(entry.state.sz),
      ) === PerpsTwapLifecycleStatus.Active,
  );
};

const adaptTwapOrderFill = (
  entry: HyperLiquidTwapSliceFillEntry,
): TwapOrderFill => ({
  fillId: entry.fill.tid.toString(),
  orderId: entry.fill.oid.toString(),
  side: entry.fill.side === 'B' ? 'buy' : 'sell',
  price: entry.fill.px,
  size: entry.fill.sz,
  fee: entry.fill.fee,
  feeToken: entry.fill.feeToken,
  ...(entry.fill.builderFee === undefined
    ? {}
    : { builderFee: entry.fill.builderFee }),
  timestamp: entry.fill.time,
  transactionHash: entry.fill.hash,
});

/**
 * Build a normalized readiness failure without exposing venue text.
 *
 * @param error - The failure that prevented trading readiness.
 * @returns A not-ready result with the public error contract.
 */
function createNotReadyResult(error: unknown): ReadyToTradeResult {
  const normalizedError = normalizeHyperLiquidError(error);
  return {
    ready: false,
    error: normalizedError.message,
    errorCode: normalizedError.errorCode,
    ...(normalizedError.errorDetails === undefined
      ? {}
      : { errorDetails: normalizedError.errorDetails }),
  };
}

/** Capability lookup result that carries resolved market metadata when ready. */
type HyperLiquidOrderCapabilityMarket =
  | Readonly<{ status: 'ready'; market: MarketInfo }>
  | Readonly<{
      status: 'unavailable';
      providerId?: PerpsProviderType;
      reason: DirectProviderScalePriceLadderUnavailableReason;
    }>;

/**
 * HyperLiquid provider implementation
 *
 * Implements the PerpsProvider interface for HyperLiquid protocol.
 * Uses the @nktkas/hyperliquid SDK for all operations.
 * Delegates to service classes for client management, wallet integration, and subscriptions.
 *
 * HIP-3 Balance Management:
 * Attempts to use HyperLiquid's native DEX abstraction for automatic collateral transfers.
 * If not supported, falls back to programmatic balance management using SDK's sendAsset.
 */
export class HyperLiquidProvider implements PerpsProvider {
  readonly protocolId = PROVIDER_CONFIG.DefaultProvider;

  // Platform dependencies for logging and debugging
  readonly #deps: PerpsPlatformDependencies;

  // Service instances
  readonly #clientService: HyperLiquidClientService;

  readonly #walletService: HyperLiquidWalletService;

  readonly #subscriptionService: HyperLiquidSubscriptionService;

  // Asset mapping
  readonly #symbolToAssetId = new Map<string, number>();

  // Per-(network, wallet, symbol) write ledger counting total starts and
  // starts per `(marginMode, leverage)` so a guard detects any write for a
  // different setting without forcing redundant fallback re-writes when two
  // concurrent orders apply the same leverage setting.
  readonly #leverageWriteLedgers = new Map<string, LeverageWriteLedger>();

  // Active per-(network, wallet, symbol) leverage writes with their requested
  // setting and conflicting-overlap flag so differing-setting overlap drains
  // and re-applies cleanly while same-setting overlap preserves one write per
  // order.
  readonly #inFlightLeverageWrites = new Map<
    string,
    Set<InFlightLeverageWrite>
  >();

  // Per-(network, wallet, symbol) serialization chain for fallback leverage
  // re-application + dispatch so concurrent orders with different leverages
  // take turns cleanly instead of invalidating each other during signing.
  readonly #leverageFallbackChains = new Map<string, Promise<void>>();

  // Cache for user fee rates to avoid excessive API calls
  /** Venue fee reads under way, by client and account. */
  readonly #userFeeReads = new WeakMap<
    InfoClient,
    Map<Hex, Promise<UserFeesResponse>>
  >();

  readonly #userFeeCache = new Map<
    string,
    {
      perpsTakerRate: number;
      perpsMakerRate: number;
      spotTakerRate: number;
      spotMakerRate: number;
      timestamp: number;
      ttl: number;
    }
  >();

  // Cache for max leverage values to avoid excessive API calls
  readonly #maxLeverageCache = new Map<
    string,
    { value: number; timestamp: number }
  >();

  // Cache for raw meta responses (shared across methods to avoid redundant API calls)
  // Filtering is applied on-demand (cheap array operations) - no need for separate processed cache
  readonly #cachedMetaByDex = new Map<string | null, MetaResponse>();

  // Fresh filtered markets used only for capability discovery. Each routed
  // DEX owns its freshness window and coalesced refresh.
  readonly #orderCapabilitiesMarketsByDex = new Map<
    string | null,
    OrderCapabilitiesMarketCacheEntry
  >();

  readonly #orderCapabilitiesRefreshByDex = new Map<
    string | null,
    Promise<MarketInfo[]>
  >();

  // Sticky for this instance. PerpsController discards disconnected providers
  // during initialization; direct callers must call initialize() before reuse.
  #isDisconnected = false;

  #disconnectOperationsInFlight = 0;

  #disconnectOperationPromise: Promise<DisconnectResult> | null = null;

  #lifecycleGeneration = 0;

  // Last known-good market list for stale fallback when every enabled DEX fails in one fetch window.
  #cachedMarketDataWithPrices: CachedMarketDataSnapshot | null = null;

  // Session cache for spot metadata (contains token info for HIP-3 collateral checks)
  // Pre-fetched in ensureReadyForTrading() to avoid API failures during order placement
  #cachedSpotMeta: SpotMetaResponse | null = null;

  // Unified DEX discovery cache — single source of truth for all perpDexs() derivatives.
  // Replaces three separate caches to eliminate desync bugs by construction.
  // All writes go through #dexDiscoveryCache.update(); readers use .state.
  readonly #dexDiscoveryCache: DexDiscoveryCacheManager;

  // Session cache for referral state (cleared on disconnect/reconnect)
  // Key: `network:userAddress`, Value: true if referral is set
  readonly #referralCheckCache = new Map<string, boolean>();

  // Session-scoped, account/network-keyed support probes. Provider instances
  // are discarded on reconnect; rejected probes are not retained.
  readonly #accountSupportByContext = new Map<
    string,
    Promise<PerpsAccountSupport>
  >();

  // Expiry for probe-derived entries in #accountSupportByContext. Venue
  // rejections recorded by #recordAccountSupport have no expiry.
  readonly #accountSupportExpiresAt = new Map<string, number>();

  // Session cache for builder fee approval state (cleared on disconnect/reconnect)
  // Key: `network:userAddress`, Value: true if builder fee is approved
  readonly #builderFeeCheckCache = new Map<string, boolean>();

  // Pending promise trackers for deduplicating concurrent calls
  // Prevents multiple signature requests when methods called simultaneously
  #ensureReadyPromise: Promise<void> | null = null;

  readonly #pendingBuilderFeeApprovals = new Map<string, Promise<void>>();

  #subscriptionBuilderApprovalEpoch = 0;

  /** Builder approvals keyed by network, account, and builder address. */
  readonly #approvedBuilderAddresses = new Set<string>();

  // Pre-compiled patterns for fast filtering
  readonly #compiledAllowlistPatterns: CompiledMarketPattern[] = [];

  readonly #compiledBlocklistPatterns: CompiledMarketPattern[] = [];

  // Fee discount context for MetaMask reward discounts (in basis points)
  #userFeeDiscountBips?: number;

  #userFeeResolution?: PerpsFeeResolution;

  // Feature flag configuration for HIP-3 market filtering
  readonly #hip3Enabled: boolean;

  readonly #allowlistMarkets: string[];

  readonly #blocklistMarkets: string[];

  // Legacy rollback switch. MetaMask production supports unified account and
  // portfolio margin. The false branch and its manual HIP-3 transfers remain
  // temporarily for rollback compatibility and will be removed separately.
  #useUnifiedAccount: boolean;

  // True once DEX discovery has succeeded with real data (not a fallback).
  // When false, #ensureReadyPromise is reset after each init so the next
  // caller retries DEX discovery instead of reusing a degraded mapping.
  #dexDiscoveryComplete = false;

  // True when the most recent #ensureUnifiedAccountEnabled run ended in a
  // transient state that warrants retry (silent agent-key failure, REST
  // userAbstraction lookup failure, or keyring locked). #ensureReady resets
  // its memoized promise when this is set so the next entry retries the
  // migration instead of returning the cached resolved promise.
  #unifiedAccountSetupNeedsRetry = false;

  // Earliest Date.now() at which #ensureReady runs the unified-account setup
  // again after its lookup failed on the WebSocket transport. 0 = no cooldown.
  #unifiedAccountTransportRetryAt = 0;

  // Pending promise to deduplicate concurrent getValidatedDexs() calls
  #pendingValidatedDexsPromise: Promise<(string | null)[]> | null = null;

  // Cache for USDC token ID from spot metadata
  #cachedUsdcTokenId?: string;

  // Scale ladders placed by this provider instance, keyed by group handle, so
  // one cancel can reach every rung. Cleared on disconnect; the rung IDs are
  // also returned to the caller as `OrderResult.childOrderIds`.
  readonly #scaleOrderGroups = new Map<string, ScaleOrderGroup>();

  // Prevent a stale open-order cache from recreating a group that this
  // provider lifecycle already canceled successfully.
  readonly #cancelledScaleOrderGroups = new Set<string>();

  // Native TWAP IDs and any manual HIP-3 collateral transfer must outlive one
  // provider instance: controller disconnect/reinitialization replaces the
  // provider while the venue schedule keeps running. Each controller messenger
  // owns one registry, so separate controller lifecycles never share handles.
  static readonly #trackedTwapOrdersByMessenger = new WeakMap<
    PerpsControllerMessengerBase,
    Map<string, TrackedTwapOrder>
  >();

  readonly #trackedTwapOrders: Map<string, TrackedTwapOrder>;

  // Told when a chase session changed.
  readonly #chaseChangeListeners = new Set<() => void>();

  #chaseFollowUps = 0;

  #chaseFollowUpTimer: ReturnType<typeof setTimeout> | undefined;

  // Chase sessions running on this provider instance, keyed by session handle.
  // Each owns a pending timer, so disconnect has to stop them.
  readonly #chaseSessions = new Map<string, ChaseSession>();

  // In-flight termination is keyed by stable strategy handle so retries share
  // one venue mutation. Completed handles remain idempotent for this provider
  // lifecycle and are cleared on disconnect.
  readonly #chaseTerminations = new Map<string, Promise<CancelOrderResult>>();

  // Provider-lifetime tombstones make every later retry idempotent. Disconnect
  // clears them with the rest of the account-scoped Chase registry.
  readonly #terminatedChaseHandles = new Set<string>();

  // Chase placements that have reserved a slot against the venue's concurrency
  // cap but have not registered their session yet. Two round trips separate the
  // two, and a reservation is what keeps concurrent placements from both
  // passing the check.
  #chasePlacementsInFlight = 0;

  // The same reservations keyed by account and network, which is the scope the
  // venue's concurrency cap applies to.
  readonly #chasePlacementsInFlightByScope = new Map<string, number>();

  // Allows lifecycle teardown to wait until every placement has either
  // registered a session or retracted its newly-rested child.
  readonly #chasePlacementWaiters = new Set<Promise<void>>();

  // Serialize background Chase mutations. Several sessions share one signer and
  // transport, so simultaneous cancel/replace ticks would create avoidable
  // signed traffic and can starve a foreground placement.
  #chaseTickQueue: Promise<void> = Promise.resolve();

  // Every strategy captures this before its round trips. A changed generation
  // prevents a late response from registering handles after disconnect.
  #strategyGeneration = 0;

  // Reference-counted because suspension and disconnect may overlap. One
  // lifecycle owner finishing must not reopen placement while another still
  // drains or tears down the provider.
  #chasePlacementBlockers = 0;

  // Track whether clients have been initialized (lazy initialization)
  #clientsInitialized = false;

  readonly #getAgentSigner: HyperLiquidCredentials['getAgentSigner'];

  readonly #hasAgentSource: HyperLiquidProviderOptions['hasAgentSource'];

  readonly #agentValiditySubscribers = new Set<AgentValiditySubscriber>();

  // Incremented by clearAgentSigners so answers pending across a clear are
  // discarded and asked again.
  #agentSignersGeneration = 0;

  // The getAgentSigner answer per network and main account (see
  // getAgentAccountKey), pending or non-null, so an agent is only used for its
  // account and network, and the agent it resolved to. An entry is dropped
  // when the venue rejects that agent.
  readonly #agentSigners = new Map<
    string,
    { answer: Promise<PerpsAgentSigner | null>; agent?: PerpsAgentSigner }
  >();

  // The account and network each agent last signed an L1 action for, keyed by
  // the lowercased address the venue reports. A rejection is attributed from
  // it rather than from the selected account, which may have changed while
  // the write was in flight; an L1 signature names no user, so one agent acts
  // for one account. Kept across clearAgentSigners, so an agent replaced while
  // its action was in flight is still recognized.
  readonly #agentSignedFor = new Map<string, AgentSignature>();

  // The binding of each wallet adapter this provider created.
  readonly #walletBindings = new WeakMap<
    HyperLiquidWalletParams,
    WalletBinding
  >();

  // The agent signature of each answered exchange request, keyed by the
  // venue answer. A "Must deposit" answer is attributed from it, so only to
  // the agent that signed that request.
  readonly #agentSignatureByAnswer = new WeakMap<object, AgentSignature>();

  readonly #getCurrentIsTestnet?: () => boolean;

  readonly #onAgentRejected: HyperLiquidProviderOptions['onAgentRejected'];

  // Promise-based lock to prevent race conditions in concurrent initialization
  #initializationPromise: Promise<void> | null = null;

  readonly #messenger: PerpsControllerMessengerBase;

  readonly #builderAddressTestnet?: string;

  readonly #builderAddressMainnet?: string;

  readonly #subscriptionBuilderAddressTestnet?: string;

  readonly #subscriptionBuilderAddressMainnet?: string;

  readonly #priceDeviationLimit: number;

  readonly #onChaseOrderMaxDistanceReached?: ChaseOrderMaxDistanceReachedHandler;

  readonly #onWaitingChaseSettled?: WaitingChaseSettledHandler;

  constructor(options: HyperLiquidProviderOptions) {
    this.#deps = options.platformDependencies;
    this.#messenger = options.messenger;
    const trackedTwapOrders =
      HyperLiquidProvider.#trackedTwapOrdersByMessenger.get(this.#messenger) ??
      new Map<string, TrackedTwapOrder>();
    HyperLiquidProvider.#trackedTwapOrdersByMessenger.set(
      this.#messenger,
      trackedTwapOrders,
    );
    this.#trackedTwapOrders = trackedTwapOrders;
    this.#builderAddressTestnet = options.builderAddressTestnet;
    this.#builderAddressMainnet = options.builderAddressMainnet;
    this.#subscriptionBuilderAddressTestnet =
      options.subscriptionBuilderAddressTestnet;
    this.#subscriptionBuilderAddressMainnet =
      options.subscriptionBuilderAddressMainnet;
    this.#getAgentSigner = options.getAgentSigner;
    this.#hasAgentSource = options.hasAgentSource;
    this.#onAgentRejected = options.onAgentRejected;
    this.#getCurrentIsTestnet = options.getCurrentIsTestnet;
    this.#onChaseOrderMaxDistanceReached =
      options.onChaseOrderMaxDistanceReached;
    this.#onWaitingChaseSettled = options.onWaitingChaseSettled;
    this.#priceDeviationLimit =
      options.priceDeviationLimit ??
      HYPERLIQUID_CONFIG.OraclePriceDeviationLimit;
    const isTestnet = options.isTestnet ?? false;

    // Dev-friendly defaults: Enable all markets by default for easier testing (discovery mode)
    this.#hip3Enabled = options.hip3Enabled ?? false;
    this.#allowlistMarkets = options.allowlistMarkets ?? [];
    this.#blocklistMarkets = options.blocklistMarkets ?? [];

    // Attempt unified account mode, fallback to programmatic transfer if unsupported
    this.#useUnifiedAccount = options.useUnifiedAccount ?? true;

    // Initialize services with injected platform dependencies
    this.#clientService = new HyperLiquidClientService(this.#deps, {
      isTestnet,
      onExchangeRequest: (
        payload: unknown,
        answer: unknown,
        wallet: HyperLiquidWalletParams,
      ): void => this.#matchAgentSignature(payload, answer, wallet),
    });
    this.#dexDiscoveryCache = new DexDiscoveryCacheManager({
      isTestnetMode: (): boolean => this.#clientService.isTestnetMode(),
      debugLogger: this.#deps.debugLogger,
      getAllowlistMarkets: (): string[] => this.#allowlistMarkets,
    });
    this.#walletService = new HyperLiquidWalletService(
      this.#deps,
      this.#messenger,
      { isTestnet },
    );
    this.#subscriptionService = new HyperLiquidSubscriptionService(
      this.#clientService,
      {
        // The subscription service may initialize the SDK clients too, so
        // its wallets are bound like the provider's.
        createWalletAdapter: (): HyperLiquidWalletParams =>
          this.#createWalletAdapter(),
        getUserAddressWithDefault: async (
          accountId?: CaipAccountId,
        ): Promise<Hex> =>
          await this.#walletService.getUserAddressWithDefault(accountId),
        getAccountStreamAddress: (accountId?: CaipAccountId): Hex =>
          this.#walletService.getAccountStreamAddress(accountId),
      },
      this.#deps,
      this.#hip3Enabled,
      [], // enabledDexs - will be populated after DEX discovery in buildAssetMapping
      this.#allowlistMarkets,
      this.#blocklistMarkets,
      this.#priceDeviationLimit,
      async () => {
        await this.#ensureClientsInitialized();
        const validatedDexs = await this.#getValidatedDexs();
        if (this.#hip3Enabled && !this.#dexDiscoveryCache.state?.validated) {
          throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE);
        }
        return validatedDexs.filter((dex): dex is string => dex !== null);
      },
    );

    // NOTE: Clients are NOT initialized here - they'll be initialized lazily
    // when first needed. This avoids accessing Engine.context before it's ready.

    // Pre-compile filter patterns for performance (invalid patterns are skipped)
    this.#compiledAllowlistPatterns = this.#compilePatternsSafely(
      this.#allowlistMarkets,
      'allowlist',
    );
    this.#compiledBlocklistPatterns = this.#compilePatternsSafely(
      this.#blocklistMarkets,
      'blocklist',
    );

    // Populate initial asset mapping if provided (used for DI in tests)
    if (options.initialAssetMapping) {
      for (const [symbol, assetId] of options.initialAssetMapping) {
        this.#symbolToAssetId.set(symbol, assetId);
      }
    }

    // Debug: Confirm batch methods exist and show HIP-3 config
    this.#deps.debugLogger.log('[HyperLiquidProvider] Constructor complete', {
      hasBatchCancel: typeof this.cancelOrders === 'function',
      hasBatchClose: typeof this.closePositions === 'function',
      protocolId: this.protocolId,
      hip3Enabled: this.#hip3Enabled,
      allowlistMarkets: this.#allowlistMarkets,
      blocklistMarkets: this.#blocklistMarkets,
      isTestnet,
    });
  }

  /**
   * Resolve the provider-owned fee policy for one placement context.
   *
   * The full context is accepted so future policies can vary by market route
   * or other order inputs without changing the provider contract. Runtime
   * callers can still bypass TypeScript, so an unknown order type falls back to
   * the revenue-preserving standard policy and is made observable.
   *
   * @param params - Fee quote or placement context.
   * @returns HyperLiquid's fee policy for this order.
   */
  #resolveOrderFeePolicy(
    params: HyperLiquidOrderFeeContext,
  ): HyperLiquidOrderFeePolicy {
    const fallbackPolicy = Object.prototype.hasOwnProperty.call(
      HYPERLIQUID_ORDER_FEE_CONFIG,
      params.orderType,
    )
      ? HYPERLIQUID_ORDER_FEE_CONFIG[params.orderType]
      : undefined;
    if (fallbackPolicy) {
      return fallbackPolicy;
    }

    this.#deps.debugLogger.log(
      'HyperLiquid: Unknown order type used the safe builder-fee policy',
      { orderType: params.orderType },
    );
    return HYPERLIQUID_ORDER_FEE_CONFIG.market;
  }

  /**
   * Return provider-owned standalone trigger, strategy and margin-mode support
   * for a routed market. HyperLiquid advertises its implemented trigger types
   * and strategies uniformly after confirming the routed market exists;
   * margin modes, price precision and size decimals follow the market's
   * metadata, and the limits are the ones placement validation enforces.
   *
   * @param params - Required market route context.
   * @returns Supported standalone trigger types, strategies and margin modes.
   */
  async getOrderCapabilities(
    params: GetOrderCapabilitiesParams,
  ): Promise<DirectProviderOrderCapabilities> {
    const result = await this.#getOrderCapabilityMarket(params.symbol);
    if (result.status === 'unavailable') {
      return result;
    }
    const crossSupported = isCrossMarginSupported(result.market);
    const supportedMarginModes: readonly MarginMode[] = Object.freeze(
      crossSupported ? ['isolated', 'cross'] : ['isolated'],
    );
    const { marginMode } = result.market;
    const crossMarginUnavailableReason =
      marginMode === 'noCross' || marginMode === 'strictIsolated'
        ? marginMode
        : ('isolatedOnly' as const);
    const marginModes = crossSupported
      ? { supportedMarginModes }
      : { supportedMarginModes, crossMarginUnavailableReason };
    // Copied: the market list is cached, and the estimates take a mutable
    // tier array.
    const marginTiers = result.market.marginTiers?.map((tier) => ({ ...tier }));
    const venueMarket = { ...marginModes, ...(marginTiers && { marginTiers }) };
    const { szDecimals } = result.market;
    if (
      !Number.isInteger(szDecimals) ||
      szDecimals < 0 ||
      szDecimals > DECIMAL_PRECISION_CONFIG.MaxPriceDecimals
    ) {
      return Object.freeze({
        ...HYPERLIQUID_ORDER_CAPABILITIES,
        ...venueMarket,
      });
    }
    return Object.freeze({
      ...HYPERLIQUID_ORDER_CAPABILITIES,
      ...venueMarket,
      pricePrecision: Object.freeze({
        type: 'significant_figures',
        maxSignificantFigures: DECIMAL_PRECISION_CONFIG.MaxSignificantFigures,
        maxDecimals: DECIMAL_PRECISION_CONFIG.MaxPriceDecimals - szDecimals,
      }),
      orderLimits: Object.freeze({
        sizeDecimals: szDecimals,
        minOrderNotionalUsd: this.#getMinimumOrderSize(),
        minimumAppliesTo: 'all_orders',
        scaleOrderCount: Object.freeze({ ...SCALE_ORDER_COUNT }),
        twap: Object.freeze({
          minDurationMinutes: HYPERLIQUID_TWAP_LIMITS.MinDurationMinutes,
          maxDurationMinutes: HYPERLIQUID_TWAP_LIMITS.MaxDurationMinutes,
          minNotionalUsd: HYPERLIQUID_TWAP_LIMITS.MinNotionalUsd,
        }),
        maxOraclePriceDeviation: this.#priceDeviationLimit,
      }),
    });
  }

  /**
   * Report the margin mode HyperLiquid currently binds to a market, so
   * clients can match what order placement will accept.
   *
   * @param params - Market and optional provider route.
   * @returns The current lock, or unavailable when it cannot be read.
   */
  async getMarginModeLock(
    params: GetMarginModeLockParams,
  ): Promise<PerpsMarginModeLock> {
    const lifecycleGeneration = this.#lifecycleGeneration;
    try {
      await this.#ensureClientsInitialized();
      this.#clientService.ensureInitialized();
      const lock = await this.#readMarginModeLock(params.symbol);
      this.#assertProviderLifecycleCurrent(
        lifecycleGeneration,
        'Margin mode lock read',
      );
      return lock
        ? { status: 'locked', providerId: this.protocolId, ...lock }
        : { status: 'unlocked', providerId: this.protocolId };
    } catch (error) {
      this.#deps.debugLogger.log('HyperLiquid: Margin mode lock unavailable', {
        symbol: params.symbol,
        error: ensureError(error, 'HyperLiquidProvider.getMarginModeLock')
          .message,
      });
      return {
        status: 'unavailable',
        providerId: this.protocolId,
        reason: 'provider_unavailable',
      };
    }
  }

  /**
   * Report how much margin an isolated position can take in and release.
   * `maxAdd` is what `updateIsolatedMargin` accepts: on Unified and Portfolio
   * Margin accounts the free spot USDC (`spendableBalance`, spot total less
   * every margin in use, Cross included); on Standard accounts the perps
   * `withdrawable` of the position's DEX. `maxRemove` is
   * `calculateMaxRemovableMargin`, or 0 on a market that prohibits removal.
   * An unknown market, margin mode or position figure, or a failed read, is
   * `account_unknown`; an account mode without isolated margin limits is
   * `provider`.
   *
   * @param params - Market and optional provider route.
   * @returns The limits, or a typed unavailable result.
   */
  async getMarginAdjustmentLimits(
    params: GetMarginAdjustmentLimitsParams,
  ): Promise<MarginAdjustmentLimits> {
    const lifecycleGeneration = this.#lifecycleGeneration;
    try {
      await this.#ensureClientsInitialized();
      this.#clientService.ensureInitialized();
      const limits = await this.#readMarginAdjustmentLimits(params.symbol);
      if (lifecycleGeneration !== this.#lifecycleGeneration) {
        return { status: 'unavailable', reason: 'account_unknown' };
      }
      return limits;
    } catch (error) {
      this.#deps.debugLogger.log(
        'HyperLiquid: Margin adjustment limits unavailable',
        {
          symbol: params.symbol,
          error: ensureError(
            error,
            'HyperLiquidProvider.getMarginAdjustmentLimits',
          ).message,
        },
      );
      // A failed read is retryable; `provider` is for unsupported modes.
      return { status: 'unavailable', reason: 'account_unknown' };
    }
  }

  /**
   * Stream an isolated position's margin adjustment limits from the live
   * account and position streams, with the same rules as
   * `getMarginAdjustmentLimits`: Unified and Portfolio Margin add from the
   * account's `spendableBalance`, Standard from its DEX's withdrawable. The
   * market comes from the session's metadata cache. The callback receives the
   * limits once the market is known, then each change.
   *
   * @param params - Market, optional account, callback and error handler.
   * @returns A cleanup function to unsubscribe.
   */
  subscribeToMarginAdjustmentLimits(
    params: SubscribeMarginAdjustmentLimitsParams,
  ): () => void {
    const { symbol, callback } = params;
    const { dex } = parseAssetName(symbol);
    let account: AccountState | undefined;
    let positions: Position[] | undefined;
    let market: MarketInfo | undefined;
    let marketKnown = false;
    let closed = false;
    let last: string | undefined;
    const emit = (): void => {
      if (closed || !marketKnown) {
        return;
      }
      let limits: MarginAdjustmentLimits;
      const mode = account?.accountMode;
      if (!account || !positions || mode === undefined) {
        limits = { status: 'unavailable', reason: 'account_unknown' };
      } else if (
        !hyperLiquidModeFoldsSpot(mode) &&
        !isHyperLiquidStandardMode(mode)
      ) {
        limits = { status: 'unavailable', reason: 'provider' };
      } else {
        const maxAdd = isHyperLiquidStandardMode(mode)
          ? account.subAccountBreakdown?.[dex ?? 'main']?.withdrawableBalance
          : account.spendableBalance;
        limits =
          maxAdd === undefined
            ? { status: 'unavailable', reason: 'account_unknown' }
            : this.#computeMarginAdjustmentLimits(
                maxAdd,
                positions.find((item) => item.symbol === symbol),
                market,
              );
      }
      const key = JSON.stringify(limits);
      if (key !== last) {
        last = key;
        callback(limits);
      }
    };
    const fail = (error: unknown): void => {
      if (!closed) {
        params.onError?.(
          ensureError(
            error,
            'HyperLiquidProvider.subscribeToMarginAdjustmentLimits',
          ),
        );
      }
    };
    const stopAccount = this.subscribeToAccount({
      onError: fail,
      callback: (next) => {
        account = next ?? undefined;
        emit();
      },
    });
    let stopPositions: () => void;
    try {
      stopPositions = this.subscribeToPositions({
        onError: fail,
        callback: (next) => {
          positions = next;
          emit();
        },
      });
    } catch (error) {
      // The caller gets no cleanup for streams that did not both open.
      closed = true;
      stopAccount();
      throw error;
    }
    this.#fetchMarketsForDex({ dex })
      .then((markets) => {
        market = markets.find((item) => item.name === symbol);
        marketKnown = true;
        emit();
        return marketKnown;
      })
      // Without the market the limits would be a guess: the stream reports
      // the failure and is opened again.
      .catch(fail);
    return () => {
      closed = true;
      stopAccount();
      stopPositions();
    };
  }

  /**
   * Stream the round trip of the WebSocket keepalive ping the transport
   * already sends, in whole milliseconds. The last measurement, when there
   * is one, is delivered at once.
   *
   * @param params - Callback.
   * @returns A cleanup function to unsubscribe.
   */
  subscribeToConnectionLatency(
    params: SubscribeConnectionLatencyParams,
  ): () => void {
    return this.#clientService.subscribeToLatency(params.callback);
  }

  /**
   * Report whether the account's agent is valid for the venue: resolved
   * through `getAgentSigner` and listed by `extraAgents` before its
   * `validUntil`. The callback receives one read at once, then a new value
   * when agents are set or cleared (`clearAgentSigners`), when the venue
   * rejects the agent, and at the agent's `validUntil` (a one-shot timeout).
   *
   * @param params - Optional account, callback and error handler.
   * @returns A cleanup function to unsubscribe.
   */
  subscribeToTradingAgentValidity(
    params: SubscribeTradingAgentValidityParams,
  ): () => void {
    let closed = false;
    let readId = 0;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    let last: string | undefined;
    const clearDeadline = (): void => {
      clearTimeout(deadline);
      deadline = undefined;
    };
    // One timeout at the agent's expiry; a deadline beyond the longest
    // `setTimeout` delay is re-armed when it fires.
    function armDeadline(agentAddress: Hex, validUntil: number): void {
      deadline = setTimeout(
        () => {
          deadline = undefined;
          if (Date.now() >= validUntil) {
            emit({ status: 'invalid', reason: 'expired', agentAddress });
          } else {
            armDeadline(agentAddress, validUntil);
          }
        },
        Math.min(Math.max(validUntil - Date.now(), 0), MAX_TIMEOUT_MS),
      );
    }
    function emit(validity: PerpsTradingAgentValidity): void {
      clearDeadline();
      if (validity.status === 'valid' && validity.validUntil !== null) {
        armDeadline(validity.agentAddress, validity.validUntil);
      }
      const key = JSON.stringify(validity);
      if (key !== last) {
        last = key;
        params.callback(validity);
      }
    }
    const subscriber: AgentValiditySubscriber = {
      refresh: () => {
        readId += 1;
        const id = readId;
        this.#readTradingAgentValidity(params.accountId)
          .then(({ account, validity }) => {
            if (closed || id !== readId) {
              return;
            }
            subscriber.account = account;
            subscriber.agentAddress =
              'agentAddress' in validity ? validity.agentAddress : undefined;
            emit(validity);
            if (
              validity.status === 'unknown' &&
              validity.reason === 'read_failed'
            ) {
              params.onError?.(new Error('Trading agent list read failed'));
            }
          })
          .catch((error: unknown) => {
            if (!closed && id === readId) {
              params.onError?.(
                ensureError(
                  error,
                  'HyperLiquidProvider.subscribeToTradingAgentValidity',
                ),
              );
            }
          });
      },
      reject: (agentAddress) => {
        // A read in flight predates the rejection.
        readId += 1;
        emit({ status: 'invalid', reason: 'rejected', agentAddress });
      },
    };
    this.#agentValiditySubscribers.add(subscriber);
    subscriber.refresh();
    return () => {
      closed = true;
      clearDeadline();
      this.#agentValiditySubscribers.delete(subscriber);
    };
  }

  /**
   * Read the validity of an account's agent once.
   *
   * @param accountId - The account, or the selected one.
   * @returns The account checked and its agent's validity.
   */
  async #readTradingAgentValidity(accountId?: CaipAccountId): Promise<{
    account?: PerpsAgentAccount;
    validity: PerpsTradingAgentValidity;
  }> {
    let account: PerpsAgentAccount;
    try {
      await this.#ensureClientsInitialized();
      this.#clientService.ensureInitialized();
      const mainAddress = this.#walletService.getUserAddress(
        accountId ?? (await this.getCurrentAccountId()),
      );
      account = { mainAddress, isTestnet: this.#clientService.isTestnetMode() };
    } catch {
      return { validity: { status: 'unknown', reason: 'account_unknown' } };
    }
    const hasSource =
      this.#hasAgentSource?.(account) ?? this.#getAgentSigner !== undefined;
    if (!hasSource) {
      return { account, validity: { status: 'not_required' } };
    }
    let agent: PerpsAgentSigner | null;
    try {
      agent = await this.#resolveAgentSigner(
        account.mainAddress,
        account.isTestnet,
      );
    } catch {
      return {
        account,
        validity: { status: 'unknown', reason: 'account_unknown' },
      };
    }
    if (!agent) {
      return { account, validity: { status: 'invalid', reason: 'no_agent' } };
    }
    const agentAddress = agent.address;
    try {
      const agents = await this.#clientService
        .getInfoClient({ useHttp: true })
        .extraAgents({ user: account.mainAddress });
      const listed = agents.find(
        ({ address }) => address.toLowerCase() === agentAddress.toLowerCase(),
      );
      if (!listed) {
        return {
          account,
          validity: { status: 'invalid', reason: 'not_approved', agentAddress },
        };
      }
      if (listed.validUntil !== null && listed.validUntil <= Date.now()) {
        return {
          account,
          validity: { status: 'invalid', reason: 'expired', agentAddress },
        };
      }
      return {
        account,
        validity: {
          status: 'valid',
          agentAddress,
          validUntil: listed.validUntil,
        },
      };
    } catch (error) {
      this.#deps.debugLogger.log('HyperLiquidProvider: extraAgents failed', {
        error: ensureError(error, 'HyperLiquidProvider.readAgentValidity')
          .message,
      });
      return {
        account,
        validity: { status: 'unknown', reason: 'read_failed' },
      };
    }
  }

  async #readMarginAdjustmentLimits(
    symbol: string,
  ): Promise<MarginAdjustmentLimits> {
    const { dex } = parseAssetName(symbol);
    const accountId = await this.getCurrentAccountId();
    const userAddress = this.#walletService.getUserAddress(accountId);
    const infoClient = this.#clientService.getInfoClient();
    const mode = await infoClient.userAbstraction({ user: userAddress });
    let maxAdd: string;
    let position: Position | undefined;
    if (hyperLiquidModeFoldsSpot(mode)) {
      // The account read refuses a snapshot taken after a mode change.
      const reads = await Promise.all([
        this.#readAccountState({ accountId, throwOnUnavailable: true }, mode),
        this.getPositions({
          accountId,
          throwOnUnavailable: true,
          skipCache: true,
          includeProtection: false,
        }),
      ]).catch(async (error: unknown) => {
        if (
          (await infoClient.userAbstraction({ user: userAddress })) !== mode
        ) {
          return null;
        }
        throw error;
      });
      if (!reads) {
        return { status: 'unavailable', reason: 'account_unknown' };
      }
      const [account, positions] = reads;
      maxAdd = account.spendableBalance;
      position = positions.find((item) => item.symbol === symbol);
    } else if (isHyperLiquidStandardMode(mode)) {
      const state = await infoClient.clearinghouseState(
        dex === null ? { user: userAddress } : { user: userAddress, dex },
      );
      const assetPosition = state.assetPositions.find(
        (item) =>
          item.position.coin === symbol && Number(item.position.szi) !== 0,
      );
      maxAdd = state.withdrawable;
      position =
        assetPosition &&
        adaptPositionFromSDK(assetPosition, state.crossMarginSummary);
    } else {
      return { status: 'unavailable', reason: 'provider' };
    }

    // The account can switch, or migrate collateral mode, while the reads
    // are in flight; a snapshot from another account or mode is not a limit.
    const [currentMode, currentAccount] = await Promise.all([
      infoClient.userAbstraction({ user: userAddress }),
      this.getCurrentAccountId(),
    ]);
    if (currentMode !== mode || currentAccount !== accountId) {
      return { status: 'unavailable', reason: 'account_unknown' };
    }
    const market = (await this.#fetchMarketsForDex({ dex })).find(
      (item) => item.name === symbol,
    );
    return this.#computeMarginAdjustmentLimits(maxAdd, position, market);
  }

  /**
   * Margin adjustment limits from an account's free margin, its position and
   * the market, shared by the read and the stream.
   *
   * @param maxAdd - Free margin the position can take in.
   * @param position - The market's position, if any.
   * @param market - The market, if known.
   * @returns The limits, or a typed unavailable result.
   */
  #computeMarginAdjustmentLimits(
    maxAdd: string,
    position: Position | undefined,
    market: MarketInfo | undefined,
  ): MarginAdjustmentLimits {
    if (position?.leverage.type !== 'isolated') {
      return { status: 'unavailable', reason: 'no_isolated_position' };
    }

    const addable = Number.parseFloat(maxAdd);
    if (!Number.isFinite(addable)) {
      return { status: 'unavailable', reason: 'account_unknown' };
    }
    // Only a confirmed strict-isolated market removes nothing; an unknown
    // market, margin mode or position figure is not a limit.
    const removalAllowed = isMarginRemovalAllowed(market);
    const positionLeverage = position.leverage.value;
    const currentMargin = Number.parseFloat(position.marginUsed);
    const notionalValue = Number.parseFloat(position.positionValue);
    if (
      removalAllowed === undefined ||
      positionLeverage === undefined ||
      !Number.isFinite(positionLeverage) ||
      !Number.isFinite(currentMargin) ||
      !Number.isFinite(notionalValue)
    ) {
      return { status: 'unavailable', reason: 'account_unknown' };
    }
    const maxRemove = removalAllowed
      ? calculateMaxRemovableMargin({
          currentMargin,
          positionLeverage,
          notionalValue,
        })
      : 0;
    // Margin moves in micro-USDC; truncate so the amount never exceeds it.
    const usdcUnits = 10 ** USDC_DECIMALS;
    return {
      status: 'available',
      maxAdd: addable > 0 ? maxAdd : '0',
      maxRemove: (Math.floor(maxRemove * usdcUnits) / usdcUnits).toString(),
    };
  }

  /**
   * Normalize a Scale price ladder with HyperLiquid market precision.
   *
   * @param params - Market, ladder bounds, count, and optional provider route.
   * @returns HyperLiquid-normalized prices or a typed unavailable result.
   * @throws When the ladder count or normalized range is invalid.
   */
  async getScalePriceLadder(
    params: GetScalePriceLadderParams,
  ): Promise<PerpsScalePriceLadder> {
    if (
      params.providerId !== undefined &&
      params.providerId !== this.protocolId
    ) {
      return {
        status: 'unavailable',
        providerId: this.protocolId,
        reason: 'provider_not_routable',
      };
    }

    const result = await this.#getOrderCapabilityMarket(params.symbol);
    if (result.status === 'unavailable') {
      return result;
    }

    const prices = normalizeHyperLiquidScalePriceLadder({
      minPrice: params.minPrice,
      maxPrice: params.maxPrice,
      count: params.count,
      szDecimals: result.market.szDecimals,
    });

    return { status: 'ready', providerId: this.protocolId, prices };
  }

  /**
   * Resolve fresh market metadata shared by capability and ladder reads.
   *
   * @param symbol - Market symbol, including its DEX route when applicable.
   * @returns The resolved market or a typed unavailable result.
   */
  async #getOrderCapabilityMarket(
    symbol: string,
  ): Promise<HyperLiquidOrderCapabilityMarket> {
    if (!isValidCapabilitySymbol(symbol, { allowProviderRoute: true })) {
      return {
        status: 'unavailable',
        providerId: this.protocolId,
        reason: 'invalid_symbol',
      };
    }
    if (this.#isDisconnected) {
      return {
        status: 'unavailable',
        providerId: this.protocolId,
        reason: 'provider_unavailable',
      };
    }

    const { dex } = parseAssetName(symbol);
    const lifecycleGeneration = this.#lifecycleGeneration;
    try {
      const market = (await this.#getFreshOrderCapabilityMarkets(dex)).find(
        ({ name }) => name === symbol,
      );
      this.#assertProviderLifecycleCurrent(
        lifecycleGeneration,
        'Order capability read',
      );
      return market
        ? { status: 'ready', market }
        : {
            status: 'unavailable',
            providerId: this.protocolId,
            reason: 'market_not_found',
          };
    } catch (error) {
      this.#deps.debugLogger.log(
        'HyperLiquid: Order capability market unavailable',
        {
          symbol,
          error: ensureError(
            error,
            'HyperLiquidProvider.getOrderCapabilityMarket',
          ).message,
        },
      );
      return {
        status: 'unavailable',
        providerId: this.protocolId,
        reason: 'provider_unavailable',
      };
    }
  }

  /**
   * Reject provider work that crossed an asynchronous disconnect boundary.
   *
   * @param generation - Provider lifecycle generation captured before work.
   * @param operation - Operation name included in the cancellation error.
   */
  #assertProviderLifecycleCurrent(generation: number, operation: string): void {
    if (this.#isDisconnected || generation !== this.#lifecycleGeneration) {
      this.#deps.debugLogger.log(
        'HyperLiquid: Provider operation became stale during disconnect',
        { operation },
      );
      throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
    }
  }

  /**
   * Reject cache writes from an old lifecycle or while teardown is active.
   * General reads may lazily rebuild caches after disconnect completes, but a
   * request that crossed the disconnect boundary must not repopulate them.
   *
   * @param generation - Provider lifecycle generation captured before work.
   * @param operation - Operation name included in the cancellation log.
   */
  #assertCacheWriteLifecycleCurrent(
    generation: number,
    operation: string,
  ): void {
    if (!this.#isCacheWriteLifecycleCurrent(generation, operation)) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
    }
  }

  /**
   * Check whether fetched data may still populate provider caches.
   *
   * @param generation - Provider lifecycle generation captured before work.
   * @param operation - Operation name included in the cancellation log.
   * @returns Whether a cache write is safe.
   */
  #isCacheWriteLifecycleCurrent(
    generation: number,
    operation: string,
  ): boolean {
    if (
      this.#disconnectOperationsInFlight > 0 ||
      generation !== this.#lifecycleGeneration
    ) {
      this.#deps.debugLogger.log(
        'HyperLiquid: Cache write became stale during disconnect',
        { operation },
      );
      return false;
    }
    return true;
  }

  /**
   * Return filtered market metadata fresh enough for a capability query.
   * Each DEX shares one refresh across concurrent callers, and a failed
   * refresh remains immediately retryable.
   *
   * @param dex - Routed DEX, or null for the main DEX.
   * @returns Fresh filtered markets for that route.
   */
  async #getFreshOrderCapabilityMarkets(
    dex: string | null,
  ): Promise<MarketInfo[]> {
    const lifecycleGeneration = this.#lifecycleGeneration;
    const cachedMarkets = this.#orderCapabilitiesMarketsByDex.get(dex);
    if (
      cachedMarkets &&
      Date.now() - cachedMarkets.freshAt <
        PERFORMANCE_CONFIG.OrderCapabilitiesMetaFreshnessMs
    ) {
      return cachedMarkets.markets;
    }

    let refreshPromise = this.#orderCapabilitiesRefreshByDex.get(dex);
    if (!refreshPromise) {
      refreshPromise = (async (): Promise<MarketInfo[]> => {
        const markets = await this.#fetchMarketsForDex({
          dex,
          skipCache: true,
        });
        this.#assertProviderLifecycleCurrent(
          lifecycleGeneration,
          'Order capability metadata refresh',
        );

        this.#orderCapabilitiesMarketsByDex.set(dex, {
          markets,
          freshAt: Date.now(),
        });
        return markets;
      })();
      this.#orderCapabilitiesRefreshByDex.set(dex, refreshPromise);
    }

    try {
      const markets = await refreshPromise;
      this.#assertProviderLifecycleCurrent(
        lifecycleGeneration,
        'Order capability read',
      );
      return markets;
    } finally {
      if (this.#orderCapabilitiesRefreshByDex.get(dex) === refreshPromise) {
        this.#orderCapabilitiesRefreshByDex.delete(dex);
      }
    }
  }

  /**
   * Compile market patterns safely, skipping any that fail validation.
   * Prevents a single bad pattern from crashing the entire constructor.
   *
   * @param patterns - The array of patterns to validate.
   * @param listName - The name of the list for logging context.
   * @returns The result of the operation.
   */
  #compilePatternsSafely(
    patterns: string[],
    listName: string,
  ): CompiledMarketPattern[] {
    const compiled: CompiledMarketPattern[] = [];
    for (const pattern of patterns) {
      try {
        compiled.push({ pattern, matcher: compileMarketPattern(pattern) });
      } catch (error) {
        this.#deps.logger.error(
          ensureError(error, `HyperLiquidProvider.compilePatternsSafely`),
          this.#getErrorContext('compilePatternsSafely', { listName, pattern }),
        );
      }
    }
    return compiled;
  }

  /**
   * Initialize HyperLiquid SDK clients (lazy initialization)
   *
   * This is called on first API operation to ensure Engine.context is ready.
   * Creating the wallet adapter requires accessing Engine.context.AccountTreeController,
   * which may not be available during early app initialization.
   *
   * IMPORTANT: This method awaits the WebSocket transport.ready() to ensure
   * the connection is fully established before marking initialization complete.
   */
  async #ensureClientsInitialized(): Promise<void> {
    if (this.#disconnectOperationsInFlight > 0) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
    }

    if (this.#clientsInitialized) {
      return; // Already initialized
    }

    // Reuse existing initialization promise if one is in progress
    // This prevents race conditions when multiple methods call concurrently
    if (this.#initializationPromise) {
      await this.#initializationPromise;
      if (this.#disconnectOperationsInFlight > 0) {
        throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
      }
      return;
    }

    // Create and cache the initialization promise
    this.#initializationPromise = (async (): Promise<void> => {
      // Double-check after acquiring the "lock"
      if (this.#clientsInitialized) {
        return;
      }
      if (this.#disconnectOperationsInFlight > 0) {
        throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
      }

      const wallet = this.#createWalletAdapter();
      await this.#clientService.initialize(wallet);
      if (this.#disconnectOperationsInFlight > 0) {
        throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
      }

      // Set termination callback for logging when WebSocket terminates
      // Note: Do NOT restore subscriptions here - termination means connection failed permanently
      this.#clientService.setOnTerminateCallback((error: Error) => {
        this.#deps.debugLogger.log(
          '[HyperLiquidProvider] WebSocket terminated',
          {
            error: error.message,
          },
        );
      });

      // Set reconnection callback to restore subscriptions after successful reconnection
      // This is called in handleConnectionDrop() after the WebSocket reconnects successfully
      this.#clientService.setOnReconnectCallback(async () => {
        try {
          this.#deps.debugLogger.log(
            '[HyperLiquidProvider] WebSocket reconnected, restoring subscriptions',
          );
          await this.#subscriptionService.restoreSubscriptions();
          this.#deps.streamManager.clearAllChannels();
        } catch (restoreError) {
          this.#deps.debugLogger.log(
            '[HyperLiquidProvider] Failed to restore subscriptions',
            restoreError,
          );
        }
      });

      // Only set flag AFTER successful initialization
      this.#clientsInitialized = true;

      this.#deps.debugLogger.log(
        '[HyperLiquidProvider] Clients initialized lazily',
      );
    })();

    try {
      await this.#initializationPromise;
    } finally {
      // Clear promise after completion (success or failure)
      // so future calls can retry if needed
      this.#initializationPromise = null;
    }
  }

  /**
   * Create a wallet adapter for the SDK clients, bound to the network and
   * session it is created in: its agents are resolved, and its signatures
   * attributed, for them, even when a queued write signs after a network
   * switch or a disconnect.
   *
   * @returns The wallet adapter.
   */
  #createWalletAdapter(): HyperLiquidWalletParams {
    const binding: WalletBinding = {
      isTestnet: this.#clientService.isTestnetMode(),
      generation: this.#lifecycleGeneration,
      unansweredSignatures: new Map(),
    };
    const wallet = this.#walletService.createWalletAdapter(
      async (mainAddress: Hex): Promise<PerpsAgentSigner | null> =>
        await this.#resolveTrackedAgentSigner(mainAddress, binding),
    );
    this.#walletBindings.set(wallet, binding);
    return wallet;
  }

  /**
   * Resolve the agent that signs L1 actions for a main account on a network
   * through `getAgentSigner`. A non-null answer is kept;
   * null and failures are not, so the next L1 action asks again. An answer
   * pending across clearAgentSigners is discarded and asked again.
   *
   * @param mainAddress - The selected main account.
   * @param isTestnet - The network of the wallet adapter that signs.
   * @returns The agent, or null to sign with the main account.
   */
  async #resolveAgentSigner(
    mainAddress: Hex,
    isTestnet: boolean,
  ): Promise<PerpsAgentSigner | null> {
    const account: PerpsAgentAccount = { mainAddress, isTestnet };
    const key = getAgentAccountKey(account);
    const generation = this.#agentSignersGeneration;
    let entry = this.#agentSigners.get(key);
    if (!entry) {
      if (!this.#getAgentSigner) {
        return null;
      }
      let answer: Promise<PerpsAgentSigner | null>;
      try {
        answer = this.#getAgentSigner(account);
      } catch (error) {
        answer = Promise.reject(error);
      }
      entry = { answer };
      this.#agentSigners.set(key, entry);
    }

    const pendingEntry = entry;
    // A clear while this answer was pending wins, so it is asked again. Only a
    // clear replaces a pending answer: every other removal happens once it
    // settled, after all its callers resumed.
    const isSuperseded = (): boolean =>
      generation !== this.#agentSignersGeneration;

    let agentSigner: PerpsAgentSigner | null;
    try {
      agentSigner = await pendingEntry.answer;
    } catch (error) {
      if (isSuperseded()) {
        return await this.#resolveAgentSigner(mainAddress, isTestnet);
      }
      this.#agentSigners.delete(key);
      this.#deps.debugLogger.log('HyperLiquidProvider: getAgentSigner failed', {
        error: ensureError(error, 'HyperLiquidProvider.resolveAgentSigner')
          .message,
      });
      throw new AgentSignerUnavailableError(error);
    }

    if (isSuperseded()) {
      return await this.#resolveAgentSigner(mainAddress, isTestnet);
    }
    if (agentSigner) {
      pendingEntry.agent = agentSigner;
      // The wallet adapter resolves at every L1 signature, so this records
      // the account the agent is about to sign for.
      this.#agentSignedFor.set(agentSigner.address.toLowerCase(), {
        key,
        account,
        agentAddress: agentSigner.address,
      });
    } else {
      this.#agentSigners.delete(key);
    }
    return agentSigner;
  }

  /**
   * Map and log a failed exchange write, unless the signer could not sign it
   * (`KEYRING_LOCKED`: a locked keyring, or an unavailable or rejected
   * agent), which the caller retries.
   *
   * @param error - The caught error.
   * @param method - The write that failed.
   * @param extra - Context for the log.
   * @param errorTags - Bounded tags describing the failed write.
   * @returns The mapped error.
   */
  async #reportWriteError(
    error: unknown,
    method: string,
    extra: Record<string, unknown>,
    errorTags: PerpsErrorTags,
  ): Promise<Error> {
    const signerFailure = await this.#handleSignerFailure(error, method, extra);
    if (signerFailure) {
      return signerFailure;
    }
    const mappedError = this.#mapError(error);
    this.#deps.logger.error(
      mappedError,
      await this.#getTradingErrorContext(method, mappedError, extra, errorTags),
    );
    return mappedError;
  }

  /**
   * The agent a venue rejection names, with the account and network it last
   * signed for. HyperLiquid answers "User or API Wallet 0x... does not
   * exist." with the signer's address, so for a revoked or expired agent it
   * reads like a wallet with no account. It sometimes answers "Must deposit
   * before performing actions. User: 0x..." with the main account instead;
   * that is attributed to the agent that signed the answered request (see
   * #findRevokedAgent).
   *
   * @param error - The caught error.
   * @returns The rejected agent, with its address as the host supplied it
   * and the account it signed for, or undefined.
   */
  async #findRejectedAgent(
    error: unknown,
  ): Promise<AgentSignature | undefined> {
    if (this.#agentSignedFor.size === 0) {
      return undefined;
    }
    const { message } = ensureError(
      error,
      'HyperLiquidProvider.findRejectedAgent',
    );
    const answer = getVenueAnswer(error);
    const signature = isStatusObject(answer)
      ? this.#agentSignatureByAnswer.get(answer)
      : undefined;
    if (isHyperLiquidUserNotFoundError(error)) {
      const reportedAddress =
        UNKNOWN_WALLET_ADDRESS_PATTERN.exec(message)?.[1]?.toLowerCase();
      if (reportedAddress === undefined) {
        return undefined;
      }
      // The agent that signed the answered request, on its wallet's network.
      // When no signature is linked to the answer (it did not come through
      // an exchange client of this provider), the account the agent last
      // signed an L1 action for.
      if (signature) {
        return signature.agentAddress.toLowerCase() === reportedAddress
          ? signature
          : undefined;
      }
      return this.#agentSignedFor.get(reportedAddress);
    }
    const mainAddress = MUST_DEPOSIT_USER_PATTERN.exec(message)?.[1];
    return mainAddress !== undefined &&
      signature?.account.mainAddress.toLowerCase() === mainAddress.toLowerCase()
      ? await this.#findRevokedAgent(signature)
      : undefined;
  }

  /**
   * The agent that signed a request the venue answered with "Must deposit
   * before performing actions", if the venue no longer lists it (revoked, or
   * past its `validUntil`). The venue answers an account with no funds the
   * same way, so the agent list decides; it is asked once per signature. A
   * signature made through the wallet of an earlier network or session is
   * not checked.
   *
   * @param signature - The agent signature of the request.
   * @returns The revoked agent, or undefined.
   */
  async #findRevokedAgent(
    signature: AgentSignature,
  ): Promise<AgentSignature | undefined> {
    const isCurrent = (): boolean =>
      signature.generation === this.#lifecycleGeneration &&
      signature.account.isTestnet === this.#clientService.isTestnetMode();
    if (!isCurrent()) {
      return undefined;
    }
    signature.approvalCheck ??= this.#isAgentListed(signature);
    const listed = await signature.approvalCheck;
    return listed || !isCurrent() ? undefined : signature;
  }

  /**
   * Resolve the agent for an L1 signature of a wallet adapter, on the
   * adapter's network, and note each signature it makes in the adapter's
   * binding, so the venue's answer to that request is attributed to it.
   *
   * @param mainAddress - The selected main account.
   * @param binding - The binding of the wallet adapter that signs.
   * @returns The agent, or null to sign with the main account.
   */
  async #resolveTrackedAgentSigner(
    mainAddress: Hex,
    binding: WalletBinding,
  ): Promise<PerpsAgentSigner | null> {
    const account: PerpsAgentAccount = {
      mainAddress,
      isTestnet: binding.isTestnet,
    };
    const agent = await this.#resolveAgentSigner(
      mainAddress,
      binding.isTestnet,
    );
    if (!agent) {
      return null;
    }
    return {
      address: agent.address,
      signTypedData: async (payload): Promise<Hex> => {
        const signature = await agent.signTypedData(payload);
        // The SDK refuses any other signature before sending the request,
        // so no answer would come for it.
        if (isHexString(signature) && signature.length === 132) {
          binding.unansweredSignatures.set(getSignatureKey(signature), {
            key: getAgentAccountKey(account),
            account,
            agentAddress: agent.address,
            generation: binding.generation,
          });
        }
        return signature;
      },
    };
  }

  /**
   * Link the venue's answer to an exchange request with the agent signature
   * the request carries, if an agent signed it.
   *
   * @param payload - The exchange request.
   * @param answer - The venue's answer, or undefined when there is none.
   * @param wallet - The wallet adapter the request was signed through.
   */
  #matchAgentSignature(
    payload: unknown,
    answer: unknown,
    wallet: HyperLiquidWalletParams,
  ): void {
    const signature =
      isStatusObject(payload) && isStatusObject(payload.signature)
        ? payload.signature.r
        : undefined;
    if (typeof signature !== 'string') {
      return;
    }
    const unansweredSignatures =
      this.#walletBindings.get(wallet)?.unansweredSignatures;
    const key = getSignatureKey(signature);
    const agentSignature = unansweredSignatures?.get(key);
    if (!agentSignature) {
      return;
    }
    unansweredSignatures?.delete(key);
    if (isStatusObject(answer)) {
      this.#agentSignatureByAnswer.set(answer, agentSignature);
    }
  }

  /**
   * Whether the venue lists an agent as approved for its main account.
   * `validUntil` is compared with this device's clock.
   *
   * @param agent - The agent and the account it signed for.
   * @param agent.account - The account the agent signed for.
   * @param agent.agentAddress - The agent.
   * @returns False when the agent is missing or expired. True when it is
   * listed, or when the list cannot be read, so the venue's error stands.
   */
  async #isAgentListed({
    account,
    agentAddress,
  }: {
    account: PerpsAgentAccount;
    agentAddress: Hex;
  }): Promise<boolean> {
    try {
      const agents = await this.#clientService
        .getInfoClient({ useHttp: true })
        .extraAgents({ user: account.mainAddress });
      const listed = agents.find(
        ({ address }) => address.toLowerCase() === agentAddress.toLowerCase(),
      );
      return (
        listed !== undefined &&
        (listed.validUntil === null || listed.validUntil > Date.now())
      );
    } catch (error) {
      this.#deps.debugLogger.log('HyperLiquidProvider: extraAgents failed', {
        error: ensureError(error, 'HyperLiquidProvider.isAgentListed').message,
      });
      return true;
    }
  }

  /**
   * Handle a venue rejection of an agent: drop it if it is still the
   * resolved one, so the next L1 action asks for one again, and tell the
   * owner of the bindings.
   *
   * @param error - The caught error.
   * @returns True when the error was the rejection of an agent.
   */
  async #evictRejectedAgent(error: unknown): Promise<boolean> {
    const rejected = await this.#findRejectedAgent(error);
    if (!rejected) {
      return false;
    }
    const { account, key, agentAddress } = rejected;
    if (this.#agentSigners.get(key)?.agent?.address === agentAddress) {
      this.#agentSigners.delete(key);
    }
    this.#deps.debugLogger.log(
      'HyperLiquidProvider: agent rejected by the venue, asking again',
      { agent: agentAddress },
    );
    for (const subscriber of this.#agentValiditySubscribers) {
      if (
        subscriber.account &&
        getAgentAccountKey(subscriber.account) === key &&
        subscriber.agentAddress?.toLowerCase() === agentAddress.toLowerCase()
      ) {
        subscriber.reject(agentAddress);
      }
    }
    try {
      this.#onAgentRejected?.(account, agentAddress);
    } catch (callbackError) {
      this.#deps.debugLogger.log('HyperLiquidProvider: onAgentRejected threw', {
        error: ensureError(
          callbackError,
          'HyperLiquidProvider.evictRejectedAgent',
        ).message,
      });
    }
    return true;
  }

  /**
   * Whether an exchange write failed because its signer could not sign it:
   * a locked keyring, an unavailable agent, or an agent the venue rejected.
   * It does not evict; the caller that reports the failure classifies it.
   *
   * @param error - The caught error.
   * @returns True for a signer failure.
   */
  async #isSignerFailure(error: unknown): Promise<boolean> {
    return (
      isKeyringLockedError(error) ||
      isAgentSignerUnavailableError(error) ||
      (await this.#findRejectedAgent(error)) !== undefined
    );
  }

  /**
   * Classify a failed exchange write whose signer could not sign it, evicting
   * a rejected agent. The next attempt retries.
   *
   * @param error - The caught error.
   * @returns `KEYRING_LOCKED` for a signer failure, else undefined.
   */
  async #classifySignerFailure(error: unknown): Promise<Error | undefined> {
    const rejectedAgent = await this.#evictRejectedAgent(error);
    return rejectedAgent ||
      isKeyringLockedError(error) ||
      isAgentSignerUnavailableError(error)
      ? new Error(PERPS_ERROR_CODES.KEYRING_LOCKED)
      : undefined;
  }

  /**
   * Classify a failed write whose signer could not sign it, and note it as
   * retryable instead of reporting it.
   *
   * @param error - The caught error.
   * @param method - The write that failed.
   * @param extra - Context for the debug log.
   * @returns `KEYRING_LOCKED` for a signer failure, else undefined.
   */
  async #handleSignerFailure(
    error: unknown,
    method: string,
    extra: Record<string, unknown>,
  ): Promise<Error | undefined> {
    const signerFailure = await this.#classifySignerFailure(error);
    if (signerFailure) {
      this.#logRetryableSignerFailure(method, extra);
    }
    return signerFailure;
  }

  /**
   * Note a write that failed because its signer could not sign it; the
   * caller retries it, so it is not reported as an error.
   *
   * @param method - The write that failed.
   * @param extra - Context for the debug log.
   */
  #logRetryableSignerFailure(
    method: string,
    extra: Record<string, unknown>,
  ): void {
    this.#deps.debugLogger.log(
      `[${method}] Signer unavailable, the write can be retried`,
      extra,
    );
  }

  /**
   * Decide whether the wallet has a Hyperliquid account.
   *
   * Hyperliquid accounts are created server-side on first USDC deposit.
   * Before that, every user-scoped exchange write rejects with
   * "User or API Wallet 0x... does not exist." — formerly the top source
   * of `feature:perps` Sentry events (Sentry issues METAMASK-MOBILE-4XB5
   * iOS / 4Q4M Android: ~530k events / ~100k users in 14d on 7.75.1).
   *
   * Probes `infoClient.userNonFundingLedgerUpdates` and caches a positive
   * result in `PerpsSigningCache.walletRegistered`. Negative results are NOT
   * cached — the wallet may deposit between checks; the next entry must
   * re-probe. The probe is cheap (~100ms), non-throwing, and returns the
   * full deposit/withdraw history. A non-empty array means the wallet has
   * interacted with Hyperliquid at least once — necessary and sufficient
   * for `agentSetAbstraction` / `setReferrer` to
   * succeed.
   *
   * If the probe itself throws (transient network), returns `true` and does
   * not cache — fail open so one bad probe never traps a real Hyperliquid
   * user in the deferred state.
   *
   * @param userAddress - The wallet address to check.
   * @param network - The network environment (mainnet | testnet).
   * @returns True if the wallet has been observed on Hyperliquid OR if
   * the probe was inconclusive (fail open). False only when the probe
   * succeeded AND returned an empty ledger.
   * @private
   */
  async #isWalletOnHyperliquid(
    userAddress: string,
    network: 'mainnet' | 'testnet',
  ): Promise<boolean> {
    const cached = PerpsSigningCache.getWalletRegistered(network, userAddress);
    if (cached?.registered) {
      return true;
    }

    try {
      const infoClient = this.#clientService.getInfoClient();
      const ledger = await infoClient.userNonFundingLedgerUpdates({
        user: userAddress,
        startTime: 0,
      });
      const registered = Array.isArray(ledger) && ledger.length > 0;
      if (registered) {
        PerpsSigningCache.setWalletRegistered(network, userAddress, true);
      }
      return registered;
    } catch (error) {
      // Fail open. A transient probe failure must never prevent a
      // legitimate Hyperliquid user from completing migration / referral
      // setup. The next entry will re-probe.
      this.#deps.debugLogger.log(
        '[isWalletOnHyperliquid] Probe failed, assuming registered',
        {
          network,
          user: userAddress,
          error: ensureError(error, 'HyperLiquidProvider.isWalletOnHyperliquid')
            .message,
        },
      );
      return true;
    }
  }

  /**
   * Decide whether the Hyperliquid account is a multi-sig account.
   *
   * Hyperliquid rejects every single-signer exchange write for a converted
   * multi-sig account with `ApiRequestError: Multi-sig required`, so the
   * unified-account migration must not be attempted for those accounts.
   *
   * If the probe throws (transient network), returns `undefined` so callers
   * can fail open without caching the transient result.
   * The `isHyperLiquidMultiSigRequiredError` fallback in the write's catch
   * block remains the safety net.
   *
   * @param userAddress - The wallet address to check.
   * @param infoClient - Optional captured reader for an operation-scoped probe.
   * @returns True for multi-sig, false for single-signer, or undefined when
   * the probe could not complete.
   * @private
   */
  async #isHyperliquidMultiSigAccount(
    userAddress: string,
    infoClient?: InfoClient,
  ): Promise<boolean | undefined> {
    try {
      const reader = infoClient ?? this.#clientService.getInfoClient();
      const signers = await reader.userToMultiSigSigners({
        user: userAddress,
      });
      return signers !== null && signers !== undefined;
    } catch (error) {
      this.#deps.debugLogger.log(
        '[isHyperliquidMultiSigAccount] Probe failed, assuming single-signer',
        {
          user: userAddress,
          error: ensureError(
            error,
            'HyperLiquidProvider.isHyperliquidMultiSigAccount',
          ).message,
        },
      );
      return undefined;
    }
  }

  #getAccountSupportCacheKey(
    network: 'mainnet' | 'testnet',
    userAddress: string,
  ): string {
    return `${network}:${userAddress.toLowerCase()}`;
  }

  #recordUnsupportedAccount(
    network: 'mainnet' | 'testnet',
    userAddress: string,
  ): void {
    const cacheKey = this.#getAccountSupportCacheKey(network, userAddress);
    this.#accountSupportByContext.set(
      cacheKey,
      Promise.resolve({ isSupported: false, reason: 'multi_sig_account' }),
    );
    this.#accountSupportExpiresAt.delete(cacheKey);
  }

  #assertCachedAccountWritable(
    cacheKey: string,
    support: PerpsAccountSupport | undefined,
  ): void {
    // A nonexpiring entry is a refusal recorded while a write can be
    // awaiting a probe or checking that the captured account is still active.
    const hasRecordedRefusal =
      this.#accountSupportByContext.has(cacheKey) &&
      !this.#accountSupportExpiresAt.has(cacheKey);
    if (support?.isSupported === false || hasRecordedRefusal) {
      throw new Error(PERPS_ERROR_CODES.EXCHANGE_MULTI_SIG_REQUIRED);
    }
  }

  /**
   * Replace an optimistic support result after the venue authoritatively
   * rejects a write from the account that supplied its signature.
   *
   * The captured context, rather than the currently selected account, owns the
   * rejection because selection may change while the request is in flight.
   *
   * @param error - The failed write or mapped account-mode error.
   * @param accountContext - Account and network that authorized the write.
   * @returns Whether the rejection requires Hyperliquid multi-signature.
   */
  #recordUnsupportedAccountFromError(
    error: unknown,
    accountContext: AccountSupportContext,
  ): boolean {
    if (!isHyperLiquidMultiSigRequiredError(error)) {
      return false;
    }

    this.#recordUnsupportedAccount(
      accountContext.network,
      accountContext.userAddress,
    );
    return true;
  }

  /**
   * Correct support from errors returned as resolved per-entry statuses.
   *
   * @param statuses - Venue status entries.
   * @param answer - Full venue answer that owns the statuses.
   * @param accountContext - Account and network that authorized the write.
   * @returns Whether any status requires Hyperliquid multi-signature.
   */
  #recordUnsupportedAccountFromStatuses(
    statuses: unknown[],
    answer: unknown,
    accountContext: AccountSupportContext,
  ): boolean {
    return statuses.some(
      (status) =>
        isStatusObject(status) &&
        typeof status.error === 'string' &&
        this.#recordUnsupportedAccountFromError(
          createStatusError(status.error, answer),
          accountContext,
        ),
    );
  }

  /**
   * Record venue refusals before the SDK releases the wallet's signing lock.
   *
   * @param outcome - Exchange transport response or thrown error.
   * @param accountContext - Captured account that issued the request.
   */
  #recordUnsupportedAccountFromExchangeOutcome(
    outcome: { answer: unknown } | { error: unknown },
    accountContext: AccountSupportContext,
  ): void {
    if ('error' in outcome) {
      this.#recordUnsupportedAccountFromError(outcome.error, accountContext);
    }
    const answer =
      'answer' in outcome ? outcome.answer : getVenueAnswer(outcome.error);
    if (isStatusObject(answer)) {
      const { response } = answer;
      if (answer.status === 'err' && typeof response === 'string') {
        this.#recordUnsupportedAccountFromError(response, accountContext);
      } else if (isStatusObject(response) && isStatusObject(response.data)) {
        const { status, statuses } = response.data;
        this.#recordUnsupportedAccountFromStatuses(
          Array.isArray(statuses) ? statuses : [status],
          answer,
          accountContext,
        );
      }
    }
  }

  /**
   * Read support for an account context without initializing the provider.
   * Results are coalesced by account and network. Unsupported results stay for
   * the provider session; supported ones are re-probed after
   * HYPERLIQUID_ACCOUNT_SUPPORT_RECHECK_MS so write-time checks see a signer
   * change. Failed probes fail open and remain retryable.
   *
   * @param context - An operation-scoped account context. Defaults to the
   * currently active account and network.
   * @param refreshPositiveSupport - Recheck even a current positive decision.
   * @returns Whether the account can submit Hyperliquid actions.
   */
  async #getAccountSupportForContext(
    context?: {
      userAddress: string;
      network: 'mainnet' | 'testnet';
      infoClient?: InfoClient;
    },
    refreshPositiveSupport = false,
  ): Promise<PerpsAccountSupport> {
    const userAddress =
      context?.userAddress ??
      (await this.#walletService.getUserAddressWithDefault());
    const network =
      context?.network ??
      (this.#clientService.isTestnetMode() ? 'testnet' : 'mainnet');
    const cacheKey = this.#getAccountSupportCacheKey(network, userAddress);
    const cachedSupport = this.#accountSupportByContext.get(cacheKey);
    if (cachedSupport) {
      const expiresAt = this.#accountSupportExpiresAt.get(cacheKey);
      if (
        expiresAt === undefined ||
        (!refreshPositiveSupport && Date.now() < expiresAt)
      ) {
        return cachedSupport;
      }
      const cachedResult = await cachedSupport;
      if (this.#accountSupportByContext.get(cacheKey) !== cachedSupport) {
        // Replaced while awaiting (venue rejection or a concurrent re-probe).
        return await this.#getAccountSupportForContext(
          { userAddress, network, infoClient: context?.infoClient },
          refreshPositiveSupport,
        );
      }
      if (!cachedResult.isSupported) {
        return cachedResult;
      }
      this.#accountSupportByContext.delete(cacheKey);
      this.#accountSupportExpiresAt.delete(cacheKey);
    }

    const probe = this.#isHyperliquidMultiSigAccount(
      userAddress,
      context?.infoClient,
    );
    const support = probe.then(
      (isMultiSig): PerpsAccountSupport =>
        isMultiSig
          ? { isSupported: false, reason: 'multi_sig_account' }
          : { isSupported: true },
      (): PerpsAccountSupport => ({ isSupported: true }),
    );
    this.#accountSupportByContext.set(cacheKey, support);
    this.#accountSupportExpiresAt.set(
      cacheKey,
      Date.now() + HYPERLIQUID_ACCOUNT_SUPPORT_RECHECK_MS,
    );

    probe
      .then(
        (isMultiSig) => {
          if (
            isMultiSig === undefined &&
            this.#accountSupportByContext.get(cacheKey) === support
          ) {
            this.#accountSupportByContext.delete(cacheKey);
            this.#accountSupportExpiresAt.delete(cacheKey);
          }
        },
        () => {
          if (this.#accountSupportByContext.get(cacheKey) === support) {
            this.#accountSupportByContext.delete(cacheKey);
            this.#accountSupportExpiresAt.delete(cacheKey);
          }
        },
      )
      .catch(() => undefined);

    return support;
  }

  async #assertAccountContextCurrent(
    context: AccountSupportContext,
    operation: string,
  ): Promise<void> {
    this.#assertProviderLifecycleCurrent(
      context.lifecycleGeneration,
      operation,
    );
    await this.#assertAccountIdentityCurrent(context);
    this.#assertProviderLifecycleCurrent(
      context.lifecycleGeneration,
      operation,
    );
  }

  /**
   * Confirm that the selected address and network still match an action,
   * without requiring the provider lifecycle that created it to remain active.
   *
   * @param context - The account and network captured by the action.
   */
  async #assertAccountIdentityCurrent(
    context: AccountSupportContext,
  ): Promise<void> {
    const currentAddress = await this.#walletService
      .getUserAddressWithDefault()
      .catch(() => undefined);
    const isTestnet = this.#clientService.isTestnetMode();
    const currentNetwork = isTestnet ? 'testnet' : 'mainnet';
    if (
      currentAddress?.toLowerCase() !== context.userAddress.toLowerCase() ||
      currentNetwork !== context.network ||
      (this.#getCurrentIsTestnet?.() ?? isTestnet) !== isTestnet
    ) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
    }
  }

  /**
   * Permit best-effort rollback after teardown only while it still belongs to
   * the same address and network, and the account is not known unsupported.
   *
   * @param context - The account and network captured by the parent action.
   */
  async #assertRollbackAccountWritable(
    context: AccountSupportContext,
  ): Promise<void> {
    await this.#assertAccountIdentityCurrent(context);
    const cacheKey = this.#getAccountSupportCacheKey(
      context.network,
      context.userAddress,
    );
    const support = await this.#accountSupportByContext.get(cacheKey);
    await this.#assertAccountIdentityCurrent(context);
    this.#assertCachedAccountWritable(cacheKey, support);
  }

  /**
   * Block an action when another step has authoritatively corrected support
   * for its captured account. Refresh a positive result when it expires.
   * A retained client can retry a missing cache entry on its next write after
   * a transient probe failure.
   *
   * @param context - The account, network, and lifecycle captured by the action.
   * @param operation - Operation name included in lifecycle diagnostics.
   * @param options - Requirements for the captured write.
   * @param options.retryMissingSupport - Retry a missing support decision.
   * @param options.requireVerifiedSupport - Refuse writes if support is unavailable.
   * @param options.refreshPositiveSupport - Recheck support after signing even before expiry.
   * @param options.rollbackInfoClient - Captured HTTP reader for cleanup after teardown.
   */
  async #assertNoKnownUnsupportedAccount(
    context: AccountSupportContext,
    operation: string,
    options: {
      retryMissingSupport?: boolean;
      requireVerifiedSupport?: boolean;
      refreshPositiveSupport?: boolean;
      rollbackInfoClient?: InfoClient;
    } = {},
  ): Promise<void> {
    const {
      requireVerifiedSupport,
      retryMissingSupport,
      refreshPositiveSupport,
      rollbackInfoClient,
    } = options;
    const assertScope = rollbackInfoClient
      ? async (): Promise<void> =>
          await this.#assertAccountIdentityCurrent(context)
      : async (): Promise<void> =>
          await this.#assertAccountContextCurrent(context, operation);
    await assertScope();
    const cacheKey = this.#getAccountSupportCacheKey(
      context.network,
      context.userAddress,
    );
    const supportContext = { ...context, infoClient: rollbackInfoClient };
    if (
      refreshPositiveSupport ||
      ((retryMissingSupport || requireVerifiedSupport) &&
        !this.#accountSupportByContext.has(cacheKey))
    ) {
      await this.#getAccountSupportForContext(
        supportContext,
        refreshPositiveSupport,
      );
    }
    let supportRequest: Promise<PerpsAccountSupport> | undefined;
    let expiresAt = this.#accountSupportExpiresAt.get(cacheKey);
    do {
      if (expiresAt !== undefined && Date.now() >= expiresAt) {
        await this.#getAccountSupportForContext(supportContext);
      }
      supportRequest = this.#accountSupportByContext.get(cacheKey);
      const support = await supportRequest;
      await assertScope();
      this.#assertCachedAccountWritable(cacheKey, support);
      if (
        requireVerifiedSupport &&
        !this.#accountSupportByContext.has(cacheKey)
      ) {
        throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE);
      }
      // The decision can expire or be replaced during the identity lookup.
      expiresAt = this.#accountSupportExpiresAt.get(cacheKey);
    } while (
      this.#accountSupportByContext.get(cacheKey) !== supportRequest ||
      (expiresAt !== undefined && Date.now() >= expiresAt)
    );
  }

  /**
   * Synchronously revalidate the captured provider lifecycle, selected wallet,
   * network mode, and cached account-support refusal state right before
   * `transport.request` so a disconnect, wallet switch, or venue refusal in a
   * microtask after the async account fence cannot dispatch a signed request
   * on a captured HTTP client.
   *
   * @param context - Account, network, and lifecycle authorized for the write.
   * @param operation - Operation name included in lifecycle diagnostics.
   */
  #assertAccountWritableSync(
    context: AccountSupportContext,
    operation: string,
  ): void {
    this.#assertProviderLifecycleCurrent(
      context.lifecycleGeneration,
      operation,
    );
    let currentAddress: string | undefined;
    try {
      currentAddress = this.#walletService.getAccountStreamAddress();
    } catch {
      currentAddress = undefined;
    }
    const isTestnet = this.#clientService.isTestnetMode();
    const currentNetwork = isTestnet ? 'testnet' : 'mainnet';
    if (
      currentAddress?.toLowerCase() !== context.userAddress.toLowerCase() ||
      currentNetwork !== context.network ||
      (this.#getCurrentIsTestnet?.() ?? isTestnet) !== isTestnet
    ) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
    }
    const cacheKey = this.#getAccountSupportCacheKey(
      context.network,
      context.userAddress,
    );
    this.#assertCachedAccountWritable(cacheKey, undefined);
  }

  /**
   * Create an operation-local exchange client that revalidates its captured
   * account before signing and again immediately before transport dispatch.
   *
   * @param context - Account, network, and lifecycle authorized for the write.
   * @param operation - Operation name included in lifecycle diagnostics.
   * @param options - Optional leverage guard, support probe, and pre-transport hooks.
   * @param options.leverageGuard - Optional order leverage guard revalidated
   * right before transport dispatch with no async gap after the final check.
   * @param options.retryMissingSupport - Retry a missing account-support probe
   * at the signing and dispatch boundaries.
   * @param options.onBeforeTransportDispatch - Invoked synchronously right
   * before `transport.request('exchange', ...)` runs.
   * @param options.onPreDispatchRefusal - Invoked when the account fence
   * refuses signing or dispatch before transport.
   * @returns An exchange client fenced to the captured account context.
   */
  #getAccountGuardedExchangeClient(
    context: AccountSupportContext,
    operation: string,
    options?: {
      leverageGuard?: OrderLeverageGuard;
      retryMissingSupport?: boolean;
      onBeforeTransportDispatch?: () => void;
      onPreDispatchRefusal?: () => void;
    },
  ): ExchangeClient {
    const leverageGuard = options?.leverageGuard;
    const assertWritable = async (): Promise<void> => {
      try {
        await this.#assertNoKnownUnsupportedAccount(
          context,
          operation,
          options?.retryMissingSupport
            ? { retryMissingSupport: true }
            : undefined,
        );
      } catch (error) {
        options?.onPreDispatchRefusal?.();
        throw error;
      }
    };
    const assertLifecycleSync = (): void => {
      try {
        this.#assertAccountWritableSync(context, operation);
      } catch (error) {
        options?.onPreDispatchRefusal?.();
        throw error;
      }
    };
    const beforeRequestSync = (): void => {
      assertLifecycleSync();
      if (leverageGuard && !leverageGuard.isStillValidSync()) {
        throw new OrderLeverageInvalidatedError(leverageGuard.symbol);
      }
    };
    const beforeDispatch = leverageGuard
      ? async (): Promise<void> => {
          await assertWritable();
          beforeRequestSync();
        }
      : assertWritable;
    return this.#clientService.getExchangeClient(beforeDispatch, {
      beforeSign: assertWritable,
      beforeRequestSync,
      ...(options?.onBeforeTransportDispatch && {
        onBeforeTransportDispatch: options.onBeforeTransportDispatch,
      }),
    });
  }

  /**
   * Capture a cleanup client before placement so it can retract orders after
   * teardown, provided the issuing account is still selected on that network.
   *
   * @param accountContext - Owner of the placement and rollback.
   * @returns The exchange client for compensating cancellation.
   */
  #getRollbackExchangeClient(
    accountContext: AccountSupportContext,
  ): ExchangeClient {
    // The HTTP reader remains usable after disconnect clears the SDK clients.
    const infoClient = this.#clientService.getInfoClient({ useHttp: true });
    const assertWritable = async (): Promise<void> =>
      await this.#assertNoKnownUnsupportedAccount(accountContext, 'Rollback', {
        requireVerifiedSupport: true,
        rollbackInfoClient: infoClient,
      });
    return this.#clientService.getExchangeClient(assertWritable, {
      beforeSign: assertWritable,
      onExchangeResult: (outcome) =>
        this.#recordUnsupportedAccountFromExchangeOutcome(
          outcome,
          accountContext,
        ),
    });
  }

  async #captureAccountContext(): Promise<
    AccountSupportContext & { userAddress: Hex }
  > {
    return {
      lifecycleGeneration: this.#lifecycleGeneration,
      network: this.#clientService.isTestnetMode() ? 'testnet' : 'mainnet',
      userAddress: await this.#walletService.getUserAddressWithDefault(),
    };
  }

  /**
   * Stop an action before signing when Hyperliquid reports a native multi-sig
   * signer set for the active account.
   *
   * @param expectedContext - Existing operation context to validate, or omit
   * to capture the currently selected account and network.
   * @returns The account context whose support was checked.
   */
  async #assertAccountSupported(
    expectedContext?: AccountSupportContext,
  ): Promise<AccountSupportContext> {
    const context = expectedContext ?? (await this.#captureAccountContext());
    const support = await this.#getAccountSupportForContext(context);
    await this.#assertAccountContextCurrent(context, 'Account support check');
    const cacheKey = this.#getAccountSupportCacheKey(
      context.network,
      context.userAddress,
    );
    this.#assertCachedAccountWritable(cacheKey, support);
    return context;
  }

  /**
   * Attempt to enable HyperLiquid Unified Account mode for HIP-3 orders
   *
   * If successful, HyperLiquid automatically manages collateral transfers for HIP-3 orders.
   * If not supported, disables the flag to trigger programmatic transfer fallback.
   *
   * IMPORTANT: Uses global singleton cache to prevent repeated signing requests
   * across provider reconnections (critical for hardware wallets).
   *
   * @param options - Optional configuration.
   * @param options.allowUserSigning - When true, runs the migration for `default` / `disabled` accounts. Defaults to false so init does not surface a signing prompt; action-time entry points (trading, withdraw) pass true.
   * @param options.accountContext - Account/network/lifecycle captured by the
   * action that is allowed to authorize the migration.
   * @private
   */
  async #ensureUnifiedAccountEnabled(
    options?:
      | {
          allowUserSigning: true;
          accountContext: AccountSupportContext;
        }
      | {
          allowUserSigning?: false;
          accountContext?: never;
        },
  ): Promise<void> {
    // Without an agent, the migration is signed by the main wallet, which can
    // prompt (hardware wallets). Init calls with allowUserSigning=false so
    // viewing the Perps section never surfaces a signing dialog. Trading and
    // withdraw entry points pass allowUserSigning=true to drive the migration when
    // the user actually intends to act.
    const allowUserSigning = options?.allowUserSigning ?? false;

    // Optimistic reset — set true below only at the failure points that
    // warrant retry (silent agent failure, REST lookup failure, keyring
    // locked). Final-state outcomes (success, prompted-failure cached,
    // already-on-compatible, defer, unknown mode, feature off) leave it
    // false so #ensureReady can keep the memoized promise.
    this.#unifiedAccountSetupNeedsRetry = false;

    if (!this.#useUnifiedAccount) {
      return; // Feature disabled
    }

    const { accountContext } = options ?? {};
    const userAddress =
      accountContext?.userAddress ??
      (await this.#walletService.getUserAddressWithDefault());
    const network =
      accountContext?.network ??
      (this.#clientService.isTestnetMode() ? 'testnet' : 'mainnet');

    // Check global cache first to avoid repeated signing requests
    // This is CRITICAL for hardware wallets to prevent repeated signing prompts
    // while browsing.
    const cachedStatus = TradingReadinessCache.get(network, userAddress);
    if (cachedStatus?.attempted) {
      this.#deps.debugLogger.log(
        'HyperLiquidProvider: Unified Account setup already attempted (from global cache)',
        {
          user: userAddress,
          network,
          enabled: cachedStatus.enabled,
          note: 'Skipping to prevent repeated signing requests',
        },
      );
      return;
    }

    // Check if another provider instance is currently attempting this operation
    // This prevents concurrent signing attempts across providers during reconnection
    let inFlightPromise = PerpsSigningCache.isInFlight(
      'unifiedAccount',
      network,
      userAddress,
    );
    while (inFlightPromise) {
      this.#deps.debugLogger.log(
        'HyperLiquidProvider: Unified Account setup in-flight, waiting...',
        { network, userAddress },
      );
      await inFlightPromise;
      // The other instance may have finished without writing the cache (e.g.
      // an init-time call deferred the migration). If the cache
      // is still empty and we are an action-time caller (allowUserSigning=true),
      // we must run our own attempt — otherwise the trade/withdraw would
      // proceed in the deprecated mode.
      const postWaitCache = TradingReadinessCache.get(network, userAddress);
      if (postWaitCache?.attempted) {
        return;
      }
      // Another waiter may have taken the lock first. The lock is checked
      // and taken with no await in between, so only one waiter gets it.
      inFlightPromise = PerpsSigningCache.isInFlight(
        'unifiedAccount',
        network,
        userAddress,
      );
    }

    // Set in-flight lock to prevent concurrent attempts
    const completeInFlight = PerpsSigningCache.setInFlight(
      'unifiedAccount',
      network,
      userAddress,
    );

    let currentMode: UserAbstractionResponse | undefined;

    try {
      // Re-check cache after acquiring lock (another provider might have finished)
      const recheckCache = TradingReadinessCache.get(network, userAddress);
      if (recheckCache?.attempted) {
        this.#deps.debugLogger.log(
          'HyperLiquidProvider: Unified Account setup completed by another provider',
          { network, userAddress },
        );
        completeInFlight();
        return;
      }

      // Skip the migration entirely for wallets that have no Hyperliquid
      // account yet. HL creates accounts server-side on first USDC deposit;
      // before that, `agentSetAbstraction` rejects with "User or API Wallet 0x... does not exist." — formerly
      // the top source of `feature:perps` Sentry events on 7.75.1.
      // The probe is cheap, non-throwing, and cached.
      const isRegistered = await this.#isWalletOnHyperliquid(
        userAddress,
        network,
      );
      if (!isRegistered) {
        this.#deps.debugLogger.log(
          '[ensureUnifiedAccountEnabled] Wallet not yet on Hyperliquid, deferring migration',
          { user: userAddress, network },
        );
        this.#deps.metrics.trackPerpsEvent(PerpsAnalyticsEvent.AccountSetup, {
          [PERPS_EVENT_PROPERTY.STATUS]:
            PERPS_EVENT_VALUE.STATUS.NOT_APPLICABLE,
          [PERPS_EVENT_PROPERTY.ERROR_MESSAGE]: 'no_hl_account',
        });
        // Signal #ensureReady to drop its memoized promise so the next entry
        // re-probes. Without this, the resolved promise would be reused and
        // the wallet would stay permanently deferred until reconnect.
        this.#unifiedAccountSetupNeedsRetry = true;
        completeInFlight();
        return;
      }

      const infoClient = this.#clientService.getInfoClient();

      // Check current abstraction mode on-chain
      currentMode = await infoClient.userAbstraction({
        user: userAddress,
      });
      if (accountContext) {
        await this.#assertNoKnownUnsupportedAccount(
          accountContext,
          'Unified account mode lookup',
        );
      }

      if (
        currentMode === 'unifiedAccount' ||
        currentMode === 'portfolioMargin'
      ) {
        // portfolioMargin is a superset of unifiedAccount — it already supports
        // auto-collateral management for HIP-3 orders and is more capital-efficient.
        // Downgrading portfolio margin users to unifiedAccount would be harmful,
        // so we treat both modes as already-enabled and skip migration.
        this.#deps.debugLogger.log(
          'HyperLiquidProvider: Account already in a compatible mode, skipping migration',
          { user: userAddress, network, mode: currentMode },
        );
        this.#deps.metrics.trackPerpsEvent(PerpsAnalyticsEvent.AccountSetup, {
          [PERPS_EVENT_PROPERTY.ABSTRACTION_MODE]: currentMode,
          [PERPS_EVENT_PROPERTY.STATUS]:
            PERPS_EVENT_VALUE.STATUS.ALREADY_ENABLED,
        });
        TradingReadinessCache.set(network, userAddress, {
          attempted: true,
          enabled: true,
        });
        // Record the resolved mode in the subscription service so the next
        // aggregation folds spot correctly without waiting for #refreshSpotState.
        this.#subscriptionService.setUserAbstractionMode(
          userAddress,
          currentMode,
        );
        completeInFlight();
        return;
      }

      // Defer signing-backed transitions until the user attempts an action.
      // Cache is intentionally left untouched so the next entry re-evaluates;
      // the read-only userAbstraction call is cheap and gated by the in-flight
      // lock, preventing concurrent prompts.
      if (shouldDeferUnifiedAccountSetup(currentMode, allowUserSigning)) {
        this.#deps.debugLogger.log(
          'HyperLiquidProvider: Deferring unified account migration to action time',
          { user: userAddress, network, mode: currentMode },
        );
        completeInFlight();
        return;
      }

      // Bail on unknown modes BEFORE firing analytics or attempting dispatch.
      // Keeps `migration_required` actionable (only fires for modes we can
      // actually migrate) and avoids re-emitting on every reconnection.
      if (currentMode !== 'default' && currentMode !== 'disabled') {
        this.#deps.debugLogger.log(
          'HyperLiquidProvider: Unknown abstraction mode, skipping Unified Account migration',
          { user: userAddress, network, mode: currentMode },
        );
        completeInFlight();
        return;
      }

      // Hyperliquid rejects every single-signer exchange write for a converted
      // multi-sig account with "ApiRequestError: Multi-sig required", which
      // surfaced on the Perps tab on every entry (TAT-3214). Probe right
      // before the write so accounts that never reach one (already compatible,
      // deferred, unknown mode) do not pay the extra round trip.
      const accountSupport = await this.#getAccountSupportForContext({
        userAddress,
        network,
        infoClient,
      });
      if (!accountSupport.isSupported) {
        this.#deps.debugLogger.log(
          '[ensureUnifiedAccountEnabled] Multi-sig account, skipping unified account migration',
          { user: userAddress, network, mode: currentMode },
        );
        this.#deps.metrics.trackPerpsEvent(PerpsAnalyticsEvent.AccountSetup, {
          [PERPS_EVENT_PROPERTY.PREVIOUS_ABSTRACTION_MODE]: currentMode,
          [PERPS_EVENT_PROPERTY.STATUS]:
            PERPS_EVENT_VALUE.STATUS.NOT_APPLICABLE,
          [PERPS_EVENT_PROPERTY.ERROR_MESSAGE]: 'multi_sig_account',
        });
        // Final state: the migration can never succeed for this account, so
        // cache it as attempted with unified mode off. Action readiness blocks
        // this account before any later exchange write.
        TradingReadinessCache.set(network, userAddress, {
          attempted: true,
          enabled: false,
        });
        completeInFlight();
        return;
      }

      // Track which mode users are currently on before we attempt migration.
      // This tells us the distribution of legacy modes across our user base.
      this.#deps.metrics.trackPerpsEvent(PerpsAnalyticsEvent.AccountSetup, {
        [PERPS_EVENT_PROPERTY.ABSTRACTION_MODE]: currentMode,
        [PERPS_EVENT_PROPERTY.STATUS]:
          PERPS_EVENT_VALUE.STATUS.MIGRATION_REQUIRED,
      });

      // Enable Unified Account mode (default / disabled → unifiedAccount).
      this.#deps.debugLogger.log(
        'HyperLiquidProvider: Enabling Unified Account mode',
        {
          user: userAddress,
          network,
          previousMode: currentMode,
          note: 'HyperLiquid will auto-manage collateral for HIP-3 orders',
        },
      );

      if (accountContext) {
        await this.#assertNoKnownUnsupportedAccount(
          accountContext,
          'Unified account migration',
        );
      }
      const exchangeClient = accountContext
        ? this.#getAccountGuardedExchangeClient(
            accountContext,
            'Unified account migration dispatch',
          )
        : this.#clientService.getExchangeClient();
      await exchangeClient.agentSetAbstraction({
        abstraction: HL_ABSTRACTION_WIRE.unifiedAccount,
      });

      this.#deps.debugLogger.log(
        '✅ HyperLiquidProvider: Unified Account enabled successfully',
      );
      this.#deps.metrics.trackPerpsEvent(PerpsAnalyticsEvent.AccountSetup, {
        [PERPS_EVENT_PROPERTY.PREVIOUS_ABSTRACTION_MODE]: currentMode,
        [PERPS_EVENT_PROPERTY.ABSTRACTION_MODE]: HL_UNIFIED_ACCOUNT_MODE,
        [PERPS_EVENT_PROPERTY.STATUS]: PERPS_EVENT_VALUE.STATUS.SUCCESS,
      });
      TradingReadinessCache.set(network, userAddress, {
        attempted: true,
        enabled: true,
      });
      // Record the post-migration mode in the subscription service so it
      // immediately re-aggregates with fold=true and surfaces the unified
      // balance rather than waiting for the next #refreshSpotState.
      this.#subscriptionService.setUserAbstractionMode(
        userAddress,
        HL_UNIFIED_ACCOUNT_MODE,
      );
      completeInFlight();
    } catch (error) {
      // The signer could not sign (a locked keyring, or an unavailable or
      // rejected agent; HyperLiquid keeps the cause in `cause`): leave the
      // cache empty and retry later.
      if (await this.#classifySignerFailure(error)) {
        this.#deps.debugLogger.log(
          '[ensureUnifiedAccountEnabled] Signer unavailable, will retry later',
        );
        this.#unifiedAccountSetupNeedsRetry = true;
        completeInFlight();
        return;
      }

      // Safety net: a Hyperliquid "user does not exist" rejection slipped
      // past the proactive probe (race with deposit confirmation, transient
      // probe failure that failed open, ...). Treat as benign — do NOT
      // forward to Sentry. The walletRegistered cache stores positive
      // observations only, so no demotion is needed; the next entry will
      // re-probe.
      if (isHyperLiquidUserNotFoundError(error)) {
        this.#deps.debugLogger.log(
          '[ensureUnifiedAccountEnabled] Wallet not on Hyperliquid (race/stale-cache), deferring migration',
          { user: userAddress, network, currentMode },
        );
        this.#deps.metrics.trackPerpsEvent(PerpsAnalyticsEvent.AccountSetup, {
          ...(currentMode && {
            [PERPS_EVENT_PROPERTY.PREVIOUS_ABSTRACTION_MODE]: currentMode,
            [PERPS_EVENT_PROPERTY.ABSTRACTION_MODE]: HL_UNIFIED_ACCOUNT_MODE,
          }),
          [PERPS_EVENT_PROPERTY.STATUS]:
            PERPS_EVENT_VALUE.STATUS.NOT_APPLICABLE,
          [PERPS_EVENT_PROPERTY.ERROR_MESSAGE]: 'no_hl_account',
        });
        this.#unifiedAccountSetupNeedsRetry = true;
        completeInFlight();
        return;
      }

      // Safety net for the multi-sig probe: the account can be converted
      // between the lookup and the write, and the probe fails open on
      // transient info-API errors. Either way the rejection is a permanent
      // account-shape condition, not a failure worth reporting or retrying.
      if (isHyperLiquidMultiSigRequiredError(error)) {
        this.#deps.debugLogger.log(
          '[ensureUnifiedAccountEnabled] Multi-sig account (race/probe fallback), skipping unified account migration',
          { user: userAddress, network, mode: currentMode },
        );
        this.#recordUnsupportedAccount(network, userAddress);
        this.#deps.metrics.trackPerpsEvent(PerpsAnalyticsEvent.AccountSetup, {
          ...(currentMode && {
            [PERPS_EVENT_PROPERTY.PREVIOUS_ABSTRACTION_MODE]: currentMode,
          }),
          [PERPS_EVENT_PROPERTY.STATUS]:
            PERPS_EVENT_VALUE.STATUS.NOT_APPLICABLE,
          [PERPS_EVENT_PROPERTY.ERROR_MESSAGE]: 'multi_sig_account',
        });
        TradingReadinessCache.set(network, userAddress, {
          attempted: true,
          enabled: false,
        });
        completeInFlight();
        return;
      }

      // The WebSocket transport could not carry the lookup, typically a
      // socket that exhausted its reconnect budget (Sentry METAMASK-ZHT9).
      // That is connectivity, not a migration failure: keep it out of Sentry
      // and analytics, keep the retry flag, and have #ensureReady wait out a
      // cooldown instead of repeating the lookup on every entry.
      if (isWebSocketTransportError(error)) {
        this.#unifiedAccountTransportRetryAt =
          Date.now() + UNIFIED_ACCOUNT_TRANSPORT_RETRY_COOLDOWN_MS;
        this.#deps.debugLogger.log(
          '[ensureUnifiedAccountEnabled] WebSocket transport unavailable, will retry after cooldown',
          {
            user: userAddress,
            network,
            error: ensureError(
              error,
              'HyperLiquidProvider.ensureUnifiedAccountEnabled',
            ).message,
            cooldownMs: UNIFIED_ACCOUNT_TRANSPORT_RETRY_COOLDOWN_MS,
          },
        );
        this.#unifiedAccountSetupNeedsRetry = true;
        completeInFlight();
        return;
      }

      if (
        accountContext &&
        getHyperLiquidWriteGuardCode(error) ===
          PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE
      ) {
        completeInFlight();
        throw error;
      }

      // Agent-path failures and read-only userAbstraction lookup failures
      // are not final: signal #ensureReady to drop its memoized promise and
      // retry on the next entry instead of pinning the user in the
      // deprecated mode for the provider's lifetime.
      this.#unifiedAccountSetupNeedsRetry = true;

      const errorMessage = ensureError(
        error,
        'HyperLiquidProvider.ensureUnifiedAccountEnabled',
      ).message;

      this.#deps.debugLogger.log(
        'HyperLiquidProvider: Unified Account setup failed',
        {
          user: userAddress,
          network,
          error: errorMessage,
        },
      );

      this.#deps.metrics.trackPerpsEvent(PerpsAnalyticsEvent.AccountSetup, {
        ...(currentMode && {
          [PERPS_EVENT_PROPERTY.PREVIOUS_ABSTRACTION_MODE]: currentMode,
          [PERPS_EVENT_PROPERTY.ABSTRACTION_MODE]: HL_UNIFIED_ACCOUNT_MODE,
        }),
        [PERPS_EVENT_PROPERTY.STATUS]: PERPS_EVENT_VALUE.STATUS.FAILED,
        [PERPS_EVENT_PROPERTY.ERROR_MESSAGE]: errorMessage,
      });

      completeInFlight();

      this.#deps.logger.error(
        ensureError(error, 'HyperLiquidProvider.ensureUnifiedAccountEnabled'),
        this.#getErrorContext(
          'ensureUnifiedAccountEnabled',
          {
            note: 'Could not enable Unified Account (user rejected, or network error)',
          },
          {
            operation: PERPS_ERROR_OPERATION.ConnectionManagement,
            component: PERPS_ERROR_COMPONENT.ConnectionManager,
            action: PERPS_ERROR_ACTION.ConnectionConnection,
          },
        ),
      );
    }
  }

  /**
   * Ensure clients are initialized and asset mapping is loaded
   * Asset mapping is built once on first call and reused for the provider's lifetime
   * since HIP-3 configuration is immutable after construction
   */
  async #ensureReady(): Promise<void> {
    // If already initializing or completed, wait for/return that promise
    // This prevents duplicate initialization flows when multiple methods called concurrently
    if (this.#ensureReadyPromise) {
      this.#deps.debugLogger.log(
        '[ensureReady] Reusing existing initialization promise',
      );
      await this.#ensureReadyPromise;
      return;
    }

    this.#deps.debugLogger.log('[ensureReady] Starting new initialization');

    // Create and track initialization promise
    this.#ensureReadyPromise = (async (): Promise<void> => {
      // Lazy initialization: ensure clients are created (safe after Engine.context is ready)
      // This awaits WebSocket transport.ready() to ensure connection is established
      await this.#ensureClientsInitialized();

      // Verify clients are properly initialized
      this.#clientService.ensureInitialized();

      // Build asset mapping on first call, or retry if DEX discovery previously failed
      if (this.#symbolToAssetId.size === 0 || !this.#dexDiscoveryComplete) {
        this.#deps.debugLogger.log(
          'HyperLiquidProvider: Building asset mapping',
          {
            hip3Enabled: this.#hip3Enabled,
            allowlistMarkets: this.#allowlistMarkets,
            blocklistMarkets: this.#blocklistMarkets,
          },
        );
        await this.#buildAssetMapping();
      }

      // Attempt Unified Account migration as early as possible so users aren't
      // blocked when they try to trade. Software wallets can complete the
      // signing-backed migration during initial setup so the first trade sees
      // the unified balance. Hardware wallets remain deferred to action time to
      // avoid repeated signing prompts while browsing.
      // After a WebSocket transport failure, skip it until the cooldown is
      // over. The memoized promise is dropped while the cooldown is active
      // (see below), so a later entry retries. Action-time callers are not
      // gated.
      if (
        !this.#isDisconnected &&
        Date.now() >= this.#unifiedAccountTransportRetryAt
      ) {
        if (this.#walletService.requiresSignatureConfirmation()) {
          await this.#ensureUnifiedAccountEnabled({
            allowUserSigning: false,
          });
        } else {
          const accountContext = {
            lifecycleGeneration: this.#lifecycleGeneration,
            network: this.#clientService.isTestnetMode()
              ? 'testnet'
              : 'mainnet',
            userAddress: await this.#walletService.getUserAddressWithDefault(),
          } satisfies AccountSupportContext;
          await this.#ensureUnifiedAccountEnabled({
            allowUserSigning: true,
            accountContext,
          });
        }
      }
    })();

    // Await initialization - keep the promise so subsequent calls resolve immediately
    // The promise is only reset in disconnect() for clean reconnection,
    // or when DEX discovery was degraded so the next caller retries.
    try {
      await this.#ensureReadyPromise;
    } catch (error) {
      this.#ensureReadyPromise = null;
      throw error;
    }
    if (!this.#dexDiscoveryComplete) {
      // DEX discovery failed transiently — reset so next call retries.
      // Trading still works (main DEX mapping is populated), but HIP-3 markets
      // will be re-discovered on the next #ensureReady() call.
      this.#ensureReadyPromise = null;
    } else if (
      this.#unifiedAccountSetupNeedsRetry ||
      Date.now() < this.#unifiedAccountTransportRetryAt
    ) {
      // Silent migration / lookup / keyring-locked failure left the cache
      // empty. Without resetting the memoized promise, subsequent
      // #ensureReady calls would skip retry and the user would be stuck
      // in the deprecated mode for the provider's lifetime.
      // A run skipped by the transport cooldown must not be memoized
      // either: the shared flag can read false while an action-time
      // attempt is in flight, and the setup has to run once the cooldown
      // is over.
      this.#ensureReadyPromise = null;
    }
    this.#deps.debugLogger.log('[ensureReady] Initialization complete');
  }

  /**
   * Ensure provider is ready for TRADING operations (signing required)
   *
   * This method performs shared setup that may require user signatures:
   * - DEX abstraction enablement (for HIP-3 auto-transfers)
   * - Referral code setup (attribution)
   * - Builder fee approval when the whole action carries a builder context
   *
   * These operations are DEFERRED from ensureReady() to avoid hardware wallet prompt spam
   * when users are just viewing the Perps section (critical for hardware wallets).
   *
   * General trading readiness is independent of builder approval. Native TWAP
   * and cancellations call this with `requiresBuilderFee: false`.
   */
  #tradingSetupPromise: Promise<void> | null = null;

  #tradingSetupComplete = false;

  // Set when the referral's signer could not sign it, so trading setup is not
  // marked complete and the referral is attempted again.
  #referralSetupNeedsRetry = false;

  // Set when the builder's referral code was not ready. It is not the user's
  // to fix, so it does not hold trading setup back: the next
  // `prepareTradingWallet` checks it again, but orders do not.
  #referralAwaitsBuilderCode = false;

  readonly #builderFeeSetupPromises = new Map<string, Promise<void>>();

  // The venue's refusal of an approval per network, account and builder,
  // when signing again cannot fix it. Kept until disconnect, so the approval
  // is not asked for again.
  readonly #builderFeeRefusals = new Map<string, string>();

  /**
   * Approve the standard builder fee once for the current account and network.
   * TWAP never calls this because its native action has no builder field.
   * Without an approval failure code, approval remains non-blocking and the
   * returned context describes attribution only; it does not prove approval.
   * An approval the venue refused for a reason signing again cannot fix is
   * not asked for again until disconnect; it then fails as a failed approval
   * does.
   *
   * @param approvalFailureCode - Operation-specific error to throw when
   * approval is unavailable or fails.
   * @param options - Options.
   * @param options.reportSignerFailure - Throw `KEYRING_LOCKED` when the
   * signer could not sign the approval, even without an approval failure
   * code (the approval is otherwise non-blocking).
   * @param options.reportRefusal - Throw the venue's refusal, even without an
   * approval failure code.
   * @param accountContext - Account/network/lifecycle captured by the action
   * that is allowed to authorize this approval.
   * @returns The account, network, and configured builder for the action.
   */
  async #ensureBuilderFeeSetup(
    approvalFailureCode?: PerpsErrorCode,
    options: { reportSignerFailure?: boolean; reportRefusal?: boolean } = {},
    accountContext?: AccountSupportContext,
  ): Promise<BuilderFeeSetupContext> {
    const lifecycleGeneration =
      accountContext?.lifecycleGeneration ?? this.#lifecycleGeneration;
    const network =
      accountContext?.network ??
      (this.#clientService.isTestnetMode() ? 'testnet' : 'mainnet');
    const isTestnet = network === 'testnet';
    const userAddress =
      accountContext?.userAddress ??
      (await this.#walletService.getUserAddressWithDefault());
    const cacheKey = this.#getCacheKey(network, userAddress);
    const builderAddress = this.#getBuilderAddress(isTestnet);
    const context: BuilderFeeSetupContext = {
      network,
      userAddress,
      builderAddress,
    };
    const setupKey = this.#getApprovedBuilderKey(
      network,
      userAddress,
      builderAddress,
    );
    if (this.#builderFeeCheckCache.has(cacheKey)) {
      return context;
    }

    // An approval the signer could not sign is retryable, not a failure.
    const approvalFailure = (code: PerpsErrorCode): Error =>
      new Error(
        this.#walletService.isMainAccountSignerReady()
          ? code
          : PERPS_ERROR_CODES.KEYRING_LOCKED,
      );

    const knownRefusal = this.#builderFeeRefusals.get(setupKey);
    if (knownRefusal) {
      if (approvalFailureCode) {
        throw approvalFailure(approvalFailureCode);
      }
      if (options.reportRefusal) {
        throw new Error(knownRefusal);
      }
      return context;
    }

    let pendingApproval = this.#builderFeeSetupPromises.get(setupKey);
    if (!pendingApproval) {
      pendingApproval = this.#ensureBuilderFeeApproval(context, accountContext);
      this.#builderFeeSetupPromises.set(setupKey, pendingApproval);
    }

    try {
      await pendingApproval;
    } catch (error) {
      this.#deps.debugLogger.log(
        '[ensureBuilderFeeSetup] Builder fee approval failed',
        error,
      );
      if (
        accountContext &&
        this.#recordUnsupportedAccountFromError(error, accountContext)
      ) {
        throw new Error(PERPS_ERROR_CODES.EXCHANGE_MULTI_SIG_REQUIRED);
      }
      // A signer that could not sign is retryable, not an approval failure.
      if (approvalFailureCode || options.reportSignerFailure) {
        const signerFailure = await this.#classifySignerFailure(error);
        if (signerFailure) {
          throw signerFailure;
        }
      }
      const refusal = getBuilderFeeRefusal(error);
      // A refusal that settles after a disconnect belongs to the old session.
      if (refusal && lifecycleGeneration === this.#lifecycleGeneration) {
        this.#builderFeeRefusals.set(setupKey, refusal);
      }
      if (approvalFailureCode) {
        throw approvalFailure(approvalFailureCode);
      }
      if (refusal && options.reportRefusal) {
        throw new Error(refusal);
      }
    } finally {
      if (this.#builderFeeSetupPromises.get(setupKey) === pendingApproval) {
        this.#builderFeeSetupPromises.delete(setupKey);
      }
    }

    if (approvalFailureCode && !this.#builderFeeCheckCache.has(cacheKey)) {
      throw approvalFailure(approvalFailureCode);
    }

    return context;
  }

  #ensureReadyForTrading(options: {
    requiresBuilderFee: true;
    builderFeeApprovalFailureCode?: PerpsErrorCode;
    recheckPendingReferral?: boolean;
    accountContext?: AccountSupportContext;
  }): Promise<BuilderFeeTradingActionContext>;

  #ensureReadyForTrading(options: {
    requiresBuilderFee: boolean;
    builderFeeApprovalFailureCode?: PerpsErrorCode;
    recheckPendingReferral?: boolean;
    accountContext?: AccountSupportContext;
  }): Promise<TradingActionContext>;

  async #ensureReadyForTrading(options: {
    requiresBuilderFee: boolean;
    builderFeeApprovalFailureCode?: PerpsErrorCode;
    // Run the shared setup again to check a builder referral code that was
    // not ready. Only preparation asks for it; orders do not.
    recheckPendingReferral?: boolean;
    // Bind setup to a context captured before operation-specific reads.
    accountContext?: AccountSupportContext;
  }): Promise<TradingActionContext> {
    // First ensure basic initialization is complete
    await this.#ensureReady();
    const accountContext = await this.#assertAccountSupported(
      options.accountContext,
    );

    // The migration was deferred during init to avoid a signing prompt on
    // Perps section open. Drive it here, gated by its own cache so
    // already-migrated users are not re-prompted.
    await this.#ensureUnifiedAccountEnabled({
      allowUserSigning: true,
      accountContext,
    });
    await this.#assertNoKnownUnsupportedAccount(
      accountContext,
      'Trading setup',
    );

    // Reset right before the check, with no await in between, so a failure
    // above does not leave the setup for an order to run.
    if (options.recheckPendingReferral && this.#referralAwaitsBuilderCode) {
      this.#tradingSetupComplete = false;
    }
    if (!this.#tradingSetupComplete && !this.#tradingSetupPromise) {
      const lifecycleGeneration = this.#lifecycleGeneration;
      this.#deps.debugLogger.log(
        '[ensureReadyForTrading] Starting shared trading setup',
      );

      this.#tradingSetupPromise = (async (): Promise<void> => {
        // Pre-fetch spotMeta for HIP-3 operations (non-blocking if it fails)
        // This ensures token info (e.g. USDC token index) is available during order placement
        if (this.#hip3Enabled) {
          try {
            await this.#getCachedSpotMeta();
          } catch (error) {
            this.#deps.debugLogger.log(
              '[ensureReadyForTrading] spotMeta pre-fetch failed, will retry when needed',
              error,
            );
            // Don't throw - spotMeta will be fetched on-demand if needed
          }
        }

        // Set up referral code independently from builder-fee applicability.
        await this.#ensureReferralSet(accountContext);

        this.#assertProviderLifecycleCurrent(
          lifecycleGeneration,
          'Trading setup completion',
        );

        // Only mark complete if the main-account signer is ready (signing
        // could actually happen) and the referral does not need another
        // attempt.
        if (
          this.#walletService.isMainAccountSignerReady() &&
          !this.#referralSetupNeedsRetry
        ) {
          this.#tradingSetupComplete = true;
        }
      })();
    }

    const pendingSetup = this.#tradingSetupPromise;
    if (pendingSetup) {
      try {
        await pendingSetup;
      } finally {
        if (this.#tradingSetupPromise === pendingSetup) {
          this.#tradingSetupPromise = null;
        }
      }
    }

    const builderFeeSetupContext = options.requiresBuilderFee
      ? await this.#ensureBuilderFeeSetup(
          options.builderFeeApprovalFailureCode,
          {},
          accountContext,
        )
      : undefined;
    await this.#assertNoKnownUnsupportedAccount(
      accountContext,
      'Trading setup',
    );

    this.#deps.debugLogger.log(
      '[ensureReadyForTrading] Trading setup complete',
    );

    return {
      accountContext,
      ...(builderFeeSetupContext && { builderFeeSetupContext }),
    };
  }

  /**
   * Get current price for a symbol using WebSocket cache first, REST API fallback
   * Centralizes the price fetching pattern used across multiple methods
   *
   * @param params - Parameters for fetching price
   * @param params.symbol - The symbol to get price for
   * @param params.dexName - Optional DEX name for REST API fallback
   * @returns The current price as a number
   * @throws Error if no price is available
   */
  async #getOrFetchPrice(params: GetOrFetchPriceParams): Promise<number> {
    const { symbol, dexName } = params;

    // OPTIMIZATION: Use WebSocket price cache first (0 weight), fall back to REST (2 weight)
    const cachedPrice = this.#subscriptionService.getCachedPrice(symbol);

    if (cachedPrice) {
      const price = parseFloat(cachedPrice);
      // Validate cached price: must be positive and finite
      // Covers zero, negative, NaN, and Infinity in one check
      if (price <= 0 || !isFinite(price)) {
        this.#deps.debugLogger.log(
          'WebSocket cached price invalid for getOrFetchPrice, falling back to REST',
          { symbol, cachedPrice, parsedPrice: price },
        );
        // Fall through to REST API fallback
      } else {
        this.#deps.debugLogger.log('Using WebSocket cached price', {
          symbol,
          price,
        });
        return price;
      }
    }

    // Fallback to REST API if cache miss
    this.#deps.debugLogger.log(
      'Price cache miss for getOrFetchPrice, falling back to REST allMids',
      { symbol },
    );
    const infoClient = this.#clientService.getInfoClient({ useHttp: true });
    const mids = await infoClient.allMids(
      dexName ? { dex: dexName } : undefined,
    );
    const price = parseFloat(mids[symbol] || '0');

    // Validate REST price: must be positive and finite
    if (price <= 0 || !isFinite(price)) {
      throw new Error(`Invalid price for ${symbol}: ${price}`);
    }

    return price;
  }

  /**
   * Get fills using WebSocket cache first, falling back to REST API
   * OPTIMIZATION: Uses cached fills when available (0 API weight), only calls REST on cache miss
   *
   * Cache limitation: WebSocket cache is limited to ~100 most recent fills.
   * For historical data (e.g., position-opening fills from months ago), use getOrderFills directly.
   *
   * @param params - Optional filter parameters (startTime, symbol)
   * @returns Array of order fills
   */
  public async getOrFetchFills(
    params?: GetOrFetchFillsParams,
  ): Promise<OrderFill[]> {
    // Check WebSocket cache first (0 API weight)
    const cachedFills = this.#subscriptionService.getFillsCacheIfInitialized();

    if (cachedFills !== null) {
      this.#deps.debugLogger.log('Using WebSocket cached fills', {
        count: cachedFills.length,
        params,
      });
      return this.#filterFills(cachedFills, params);
    }

    // Fallback to REST API when cache not initialized
    this.#deps.debugLogger.log(
      'Fills cache miss for getOrFetchFills, falling back to REST',
      { params },
    );
    const restFills = await this.getOrderFills(params);
    // Apply symbol filter to REST results for consistent API behavior
    // Note: getOrderFills doesn't support symbol filtering natively
    return this.#filterFills(restFills, params);
  }

  /**
   * Filter fills array by optional startTime and symbol parameters
   *
   * @param fills - Array of fills to filter
   * @param params - Optional filter parameters
   * @param params.startTime - Start timestamp in milliseconds.
   * @param params.symbol - The trading pair symbol.
   * @returns Filtered fills array
   */
  #filterFills(
    fills: OrderFill[],
    params?: { startTime?: number; symbol?: string },
  ): OrderFill[] {
    if (!params) {
      return fills;
    }

    return fills.filter((fill) => {
      if (params.startTime && fill.timestamp < params.startTime) {
        return false;
      }
      if (params.symbol && fill.symbol !== params.symbol) {
        return false;
      }
      return true;
    });
  }

  /**
   * Get all available DEXs without allowlist filtering
   * Used when skipFilters=true in getMarkets()
   *
   * @returns Array of all DEX names (null for main DEX, strings for HIP-3 DEXs)
   */
  async #getAllAvailableDexs(): Promise<(string | null)[]> {
    const lifecycleGeneration = this.#lifecycleGeneration;
    // Use unified state if available
    if (this.#dexDiscoveryCache.state) {
      const availableHip3Dexs: string[] = [];
      this.#dexDiscoveryCache.state.raw.forEach((dex) => {
        if (dex !== null) {
          availableHip3Dexs.push(dex.name);
        }
      });
      return [null, ...availableHip3Dexs];
    }

    // Fetch fresh from API and update unified state
    const infoClient = this.#clientService.getInfoClient();
    try {
      const allDexs = await infoClient.perpDexs();
      if (!allDexs || !Array.isArray(allDexs)) {
        return [null]; // Fallback to main DEX only
      }

      this.#assertCacheWriteLifecycleCurrent(
        lifecycleGeneration,
        'DEX discovery cache write',
      );
      const state = this.#dexDiscoveryCache.update(allDexs);
      const availableHip3Dexs: string[] = [];
      state.raw.forEach((dex) => {
        if (dex !== null) {
          availableHip3Dexs.push(dex.name);
        }
      });
      return [null, ...availableHip3Dexs];
    } catch (error) {
      this.#deps.logger.error(
        ensureError(error, 'HyperLiquidProvider.getAllAvailableDexs'),
        this.#getErrorContext('getAllAvailableDexs'),
      );
      return [null]; // Fallback to main DEX only
    }
  }

  /**
   * Get validated list of DEXs to use based on feature flags and allowlist
   * Implements Step 3b from HIP-3-IMPLEMENTATION.md (lines 108-134)
   *
   * Logic Flow:
   * 1. If hip3Enabled === false → Return [null] (main DEX only)
   * 2. Fetch available DEXs via SDK: infoClient.perpDexs()
   * 3. If enabledDexs is empty [] → Return [null, ...allDiscoveredDexs] (auto-discover)
   * 4. Else filter enabledDexs against available DEXs → Return [null, ...validatedDexs] (allowlist)
   *
   * Invalid DEX names are silently filtered with debugLogger warning.
   *
   * @returns Array of DEX names to use (null = main DEX, strings = HIP-3 DEXs)
   */
  async #getValidatedDexs(): Promise<(string | null)[]> {
    // Kill switch: HIP-3 disabled, return main DEX only
    // Must check before cache — #getAllAvailableDexs() can populate
    // state.validated without the hip3Enabled gate
    if (!this.#hip3Enabled) {
      return [null];
    }

    // Return cached result if available
    if (this.#dexDiscoveryCache.state?.validated) {
      return this.#dexDiscoveryCache.state.validated;
    }

    // If a fetch is already in progress, reuse the pending promise
    // This prevents duplicate perpDexs() API calls from concurrent callers
    if (this.#pendingValidatedDexsPromise !== null) {
      this.#deps.debugLogger.log(
        '[getValidatedDexs] Reusing pending promise for perpDexs fetch',
      );
      return this.#pendingValidatedDexsPromise;
    }

    // Create and cache the pending promise for deduplication
    const pendingPromise = this.#fetchValidatedDexsInternal();
    this.#pendingValidatedDexsPromise = pendingPromise;

    try {
      const result = await pendingPromise;
      return result;
    } finally {
      // A stale request must not clear a newer lifecycle's pending request.
      if (this.#pendingValidatedDexsPromise === pendingPromise) {
        this.#pendingValidatedDexsPromise = null;
      }
    }
  }

  /**
   * Internal method that performs the actual perpDexs fetch and caching
   * Separated from getValidatedDexs to enable promise deduplication
   *
   * @returns A promise that resolves to the result.
   */
  async #fetchValidatedDexsInternal(): Promise<(string | null)[]> {
    const lifecycleGeneration = this.#lifecycleGeneration;
    // Kill switch: HIP-3 disabled, return main DEX only
    if (!this.#hip3Enabled) {
      this.#deps.debugLogger.log(
        'HyperLiquidProvider: HIP-3 disabled via hip3Enabled flag',
      );
      const state = this.#dexDiscoveryCache.update([null]);
      return state.validated;
    }

    // Fetch all available DEXs from HyperLiquid
    const infoClient = this.#clientService.getInfoClient();
    let allDexs;
    try {
      allDexs = await infoClient.perpDexs();
    } catch (error) {
      // debugLogger not logger.error: this is a handled transient failure — the app
      // recovers to main DEX via return [null]. Sending to Sentry as error() is noise.
      this.#deps.debugLogger.log(
        '[fetchValidatedDexsInternal] perpDexs() call failed, falling back to main DEX',
        {
          error: String(error),
          ...this.#getErrorContext('getValidatedDexs.perpDexs'),
        },
      );
      // Do not cache — transient error, allow retry on next call
      return [null];
    }

    // Validate API response
    if (!allDexs || !Array.isArray(allDexs)) {
      this.#deps.debugLogger.log(
        'HyperLiquidProvider: Failed to fetch DEX list (invalid response), falling back to main DEX only',
        { allDexs },
      );
      // Do not cache — may be transient, allow retry on next call
      return [null];
    }

    // Atomically update unified state (raw + validated + timestamp)
    this.#assertCacheWriteLifecycleCurrent(
      lifecycleGeneration,
      'DEX discovery cache write',
    );
    const state = this.#dexDiscoveryCache.update(allDexs);

    this.#deps.debugLogger.log(
      'HyperLiquidProvider: Available DEXs (market filtering applied at data layer)',
      {
        count: state.validated.filter((dex) => dex !== null).length,
        dexNames: state.validated.filter((dex) => dex !== null),
      },
    );

    return state.validated;
  }

  /**
   * Resolve the complete DEX set for a fail-closed operation.
   *
   * Unlike ordinary discovery, this uses HTTP and never degrades to main-only
   * when HIP-3 discovery fails.
   *
   * @returns The validated DEX set.
   */
  async #getValidatedDexsStrict(): Promise<(string | null)[]> {
    if (!this.#hip3Enabled) {
      return [null];
    }

    const isComplete = (dexs: unknown): boolean =>
      Array.isArray(dexs) &&
      dexs[0] === null &&
      dexs
        .slice(1)
        .every(
          (dex: unknown) =>
            isStatusObject(dex) &&
            typeof dex.name === 'string' &&
            dex.name.trim().length > 0,
        );
    const cached = this.#dexDiscoveryCache.state;
    if (cached && isComplete(cached.raw)) {
      return cached.validated;
    }

    const lifecycleGeneration = this.#lifecycleGeneration;
    const infoClient = this.#clientService.getInfoClient({ useHttp: true });
    let allDexs;
    try {
      allDexs = await infoClient.perpDexs();
    } catch {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE);
    }

    if (!isComplete(allDexs)) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE);
    }

    this.#assertCacheWriteLifecycleCurrent(
      lifecycleGeneration,
      'Strict DEX discovery cache write',
    );
    return this.#dexDiscoveryCache.update(allDexs).validated;
  }

  /**
   * Get cached meta response for a DEX, fetching from API if not cached
   * This helper consolidates cache logic to avoid redundant API calls across the provider
   *
   * @param params - The operation parameters.
   * @param params.dexName - DEX name (null for main DEX).
   * @param params.skipCache - If true, bypass cache and fetch fresh data.
   * @returns MetaResponse with universe data.
   * @throws Error if API returns invalid data
   */
  async #getCachedMeta(params: {
    dexName: string | null;
    skipCache?: boolean;
  }): Promise<MetaResponse> {
    const lifecycleGeneration = this.#lifecycleGeneration;
    const { dexName, skipCache } = params;
    const dexDisplayName = dexName ?? 'main';

    // Skip cache if requested (forces fresh fetch)
    if (!skipCache) {
      const cached = this.#cachedMetaByDex.get(dexName);
      if (cached) {
        this.#deps.debugLogger.log(
          '[getCachedMeta] Using cached meta response',
          {
            dex: dexDisplayName,
            universeSize: cached.universe.length,
          },
        );
        return cached;
      }
    }

    // Cache miss or skipCache=true - fetch from API.
    const meta = await this.#fetchMeta(dexName);
    const cached = await this.#cacheDexMetadataFromRead({
      dex: dexName,
      meta,
      lifecycleGeneration,
    });
    if (cached) {
      this.#deps.debugLogger.log(
        '[getCachedMeta] Fetched and cached meta response',
        {
          dex: dexDisplayName,
          universeSize: meta.universe.length,
          skipCache,
        },
      );
    }

    return meta;
  }

  /**
   * Fetch and validate metadata without mutating provider caches.
   *
   * @param dexName - DEX name, or null for the main DEX.
   * @returns Validated metadata for the requested DEX.
   */
  async #fetchMeta(dexName: string | null): Promise<MetaResponse> {
    const dexDisplayName = dexName ?? 'main';

    // Bring the SDK clients up first. This is the first client touch on the
    // write path — placeOrder resolves asset info before it ensures trading
    // readiness — so without it a cold start or a post-disconnect action fails
    // with CLIENT_NOT_INITIALIZED instead of waiting for the clients it needs.
    // Idempotent, and a warm cache hit returns above without reaching here.
    await this.#ensureClientsInitialized();
    // Metadata is request/response data, so keep this path available while a
    // failed WebSocket reconnect is retrying.
    const infoClient = this.#clientService.getInfoClient({ useHttp: true });
    // Pass dex only for HIP-3 DEXs; omit for main DEX (empty string).
    // Testnet API returns null when dex="" is explicitly sent.
    const meta = await infoClient.meta(dexName ? { dex: dexName } : undefined);

    // Defensive validation before caching
    if (!meta?.universe || !Array.isArray(meta.universe)) {
      throw new Error(
        `[HyperLiquidProvider] Invalid meta response for DEX ${dexDisplayName}: universe is ${meta?.universe ? 'not an array' : 'missing'}`,
      );
    }

    return meta;
  }

  /**
   * Write provider metadata caches only within the lifecycle that fetched it.
   *
   * @param params - Metadata and lifecycle context.
   * @param params.dex - DEX name, or null for the main DEX.
   * @param params.meta - Validated DEX metadata.
   * @param params.assetCtxs - Asset contexts shared with subscriptions, if any.
   * @param params.lifecycleGeneration - Lifecycle that produced the metadata.
   */
  #cacheDexMetadata(params: {
    dex: string | null;
    meta: MetaResponse;
    assetCtxs?: PerpsAssetCtx[];
    lifecycleGeneration: number;
  }): void {
    const { dex, meta, assetCtxs, lifecycleGeneration } = params;
    this.#assertCacheWriteLifecycleCurrent(
      lifecycleGeneration,
      'DEX metadata cache write',
    );
    this.#cachedMetaByDex.set(dex, meta);
    const subscriptionDexKey = dex ?? '';
    // The live feed maps its frames with this list, so a market listed since
    // it opened is followed once the list is read again.
    this.#subscriptionService.setDexMetaCache(subscriptionDexKey, meta);
    if (assetCtxs) {
      this.#subscriptionService.setDexAssetCtxsCache(
        subscriptionDexKey,
        assetCtxs,
      );
    }
  }

  /**
   * Cache metadata fetched for a read without discarding a valid response.
   *
   * @param params - Metadata and lifecycle context.
   * @param params.dex - DEX name, or null for the main DEX.
   * @param params.meta - Validated DEX metadata.
   * @param params.assetCtxs - Asset contexts shared with subscriptions, if any.
   * @param params.lifecycleGeneration - Lifecycle that produced the metadata.
   * @returns Whether the fetched metadata was cached.
   */
  async #cacheDexMetadataFromRead(params: {
    dex: string | null;
    meta: MetaResponse;
    assetCtxs?: PerpsAssetCtx[];
    lifecycleGeneration: number;
  }): Promise<boolean> {
    const { dex, meta, assetCtxs, lifecycleGeneration } = params;
    if (
      !this.#isCacheWriteLifecycleCurrent(
        lifecycleGeneration,
        'DEX metadata read cache write',
      )
    ) {
      return false;
    }

    try {
      this.#cacheDexMetadata({
        dex,
        meta,
        assetCtxs,
        lifecycleGeneration,
      });
      await this.#backfillAssetMapForDex(dex, meta, lifecycleGeneration);
      return true;
    } catch (error) {
      if (
        ensureError(error, 'HyperLiquidProvider.cacheDexMetadataFromRead')
          .message === PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE
      ) {
        return false;
      }
      throw error;
    }
  }

  /**
   * Backfill the asset ID map for a single DEX from a fresh meta response.
   * Used to repair partial asset mapping when an individual DEX becomes available later.
   *
   * @param dex - DEX name (null for main DEX).
   * @param meta - Meta response containing the DEX universe.
   * @param lifecycleGeneration - Lifecycle that produced the metadata.
   * @returns True if the mapping was rebuilt for the DEX.
   */
  async #backfillAssetMapForDex(
    dex: string | null,
    meta: MetaResponse,
    lifecycleGeneration: number,
  ): Promise<boolean> {
    this.#assertCacheWriteLifecycleCurrent(
      lifecycleGeneration,
      'Asset map backfill',
    );
    if (!meta?.universe || !Array.isArray(meta.universe)) {
      return false;
    }

    if (!this.#dexDiscoveryCache.state) {
      try {
        await this.#getValidatedDexs();
      } catch (error) {
        this.#deps.debugLogger.log(
          '[backfillAssetMapForDex] Unable to refresh validated DEXs before rebuilding asset map',
          {
            dex: dex ?? 'main',
            error: ensureError(
              error,
              'HyperLiquidProvider.backfillAssetMapForDex',
            ).message,
          },
        );
      }
    }

    this.#assertCacheWriteLifecycleCurrent(
      lifecycleGeneration,
      'Asset map backfill',
    );

    const allPerpDexs = this.#dexDiscoveryCache.state?.raw ?? [null];
    const perpDexIndex = allPerpDexs.findIndex((entry) => {
      if (dex === null) {
        return entry === null;
      }
      return entry?.name === dex;
    });

    if (perpDexIndex === -1) {
      this.#deps.debugLogger.log(
        '[backfillAssetMapForDex] Could not find perpDexIndex for DEX',
        { dex: dex ?? 'main' },
      );
      return false;
    }

    const { symbolToAssetId } = buildAssetMapping({
      metaUniverse: meta.universe,
      dex,
      perpDexIndex,
    });

    symbolToAssetId.forEach((assetId, coin) => {
      this.#symbolToAssetId.set(coin, assetId);
    });

    this.#deps.debugLogger.log(
      '[backfillAssetMapForDex] Rebuilt asset mapping for DEX',
      {
        dex: dex ?? 'main',
        dexAssetCount: symbolToAssetId.size,
        totalAssetCount: this.#symbolToAssetId.size,
      },
    );

    return symbolToAssetId.size > 0;
  }

  /**
   * Resolve an asset ID, repairing the DEX-specific map when meta is available but the map is stale.
   *
   * @param params - Resolution parameters.
   * @param params.symbol - Asset symbol to resolve.
   * @param params.dexName - DEX name (null for main DEX).
   * @param params.meta - Optional pre-fetched meta for the DEX.
   * @returns The asset ID.
   */
  async #getAssetIdWithRepair(params: {
    symbol: string;
    dexName: string | null;
    meta?: MetaResponse;
  }): Promise<number> {
    const lifecycleGeneration = this.#lifecycleGeneration;
    const { symbol, dexName } = params;
    const existingAssetId = this.#symbolToAssetId.get(symbol);

    if (existingAssetId !== undefined) {
      return existingAssetId;
    }

    const meta =
      params.meta ?? (await this.#getCachedMeta({ dexName: dexName ?? null }));
    const assetExistsInMeta = meta.universe.some(
      (asset) => asset.name === symbol,
    );

    if (assetExistsInMeta) {
      await this.#backfillAssetMapForDex(dexName, meta, lifecycleGeneration);
      const repairedAssetId = this.#symbolToAssetId.get(symbol);
      if (repairedAssetId !== undefined) {
        return repairedAssetId;
      }
    }

    this.#deps.debugLogger.log('Asset ID lookup failed', {
      requestedCoin: symbol,
      dexName: dexName ?? 'main',
      mapSize: this.#symbolToAssetId.size,
      mapContainsAsset: this.#symbolToAssetId.has(symbol),
      assetExistsInMeta,
      allKeys: Array.from(this.#symbolToAssetId.keys()).slice(0, 20),
    });

    throw new Error(`Asset ID not found for ${symbol}`);
  }

  /**
   * Fetch spot metadata with session-based caching
   * Contains token info (e.g. USDC token index) needed for HIP-3 collateral checks
   * Pre-fetched in ensureReadyForTrading() to ensure availability during order placement
   *
   * @returns SpotMetaResponse with tokens and universe data
   */
  async #getCachedSpotMeta(): Promise<SpotMetaResponse> {
    if (this.#cachedSpotMeta) {
      this.#deps.debugLogger.log('[getCachedSpotMeta] Using cached spotMeta', {
        tokensCount: this.#cachedSpotMeta.tokens.length,
        universeCount: this.#cachedSpotMeta.universe.length,
      });
      return this.#cachedSpotMeta;
    }

    const lifecycleGeneration = this.#lifecycleGeneration;
    const infoClient = this.#clientService.getInfoClient();
    const spotMeta = await infoClient.spotMeta();

    if (
      this.#isCacheWriteLifecycleCurrent(
        lifecycleGeneration,
        'Spot metadata cache write',
      )
    ) {
      this.#cachedSpotMeta = spotMeta;
      this.#deps.debugLogger.log(
        '[getCachedSpotMeta] Fetched and cached spotMeta',
        {
          tokensCount: spotMeta.tokens.length,
          universeCount: spotMeta.universe.length,
        },
      );
    }

    return spotMeta;
  }

  /**
   * Fetch perpDexs data with TTL-based caching
   * Returns deployerFeeScale info needed for dynamic fee calculation
   *
   * @returns Array of ExtendedPerpDex objects (null entries represent main DEX)
   */
  async #getCachedPerpDexs(): Promise<ExtendedPerpDex[]> {
    const lifecycleGeneration = this.#lifecycleGeneration;
    const now = Date.now();

    // Return cached data if still valid (uses unified state timestamp for TTL)
    if (
      this.#dexDiscoveryCache.state &&
      now - this.#dexDiscoveryCache.state.timestamp <
        HIP3_FEE_CONFIG.PerpDexsCacheTtlMs
    ) {
      const raw = this.#dexDiscoveryCache.state.raw as ExtendedPerpDex[];
      this.#deps.debugLogger.log(
        '[getCachedPerpDexs] Using cached perpDexs data',
        {
          age: `${Math.round((now - this.#dexDiscoveryCache.state.timestamp) / 1000)}s`,
          count: raw.length,
        },
      );
      return raw;
    }

    // Fetch fresh data from API
    // Note: SDK types are incomplete, but API returns deployerFeeScale
    await this.#ensureClientsInitialized();
    const infoClient = this.#clientService.getInfoClient();
    const perpDexs =
      (await infoClient.perpDexs()) as unknown as ExtendedPerpDex[];

    if (
      this.#isCacheWriteLifecycleCurrent(
        lifecycleGeneration,
        'Perp DEX cache write',
      )
    ) {
      // Atomically update unified state (raw + validated + timestamp)
      this.#dexDiscoveryCache.update(perpDexs);

      this.#deps.debugLogger.log(
        '[getCachedPerpDexs] Fetched and cached perpDexs data',
        {
          count: perpDexs.length,
          dexes: perpDexs
            .filter((dex) => dex !== null)
            .map((dex) => ({
              name: dex.name,
              deployerFeeScale: dex.deployerFeeScale,
            })),
        },
      );
    }

    return perpDexs;
  }

  /**
   * Calculate HIP-3 fee multiplier using HyperLiquid's official formula
   * Fetches deployerFeeScale from perpDexs API and growthMode from meta API
   *
   * Formula from HyperLiquid docs:
   * - scaleIfHip3 = deployerFeeScale < 1 ? deployerFeeScale + 1 : deployerFeeScale * 2
   * - growthModeScale = growthMode ? 0.1 : 1
   * - finalMultiplier = scaleIfHip3 * growthModeScale
   *
   * @param params - The operation parameters.
   * @param params.dexName - The DEX identifier (empty string for main DEX).
   * @param params.assetSymbol - The asset symbol.
   * @see https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees#fee-formula-for-developers
   * @returns The result of the operation.
   */
  async #calculateHip3FeeMultiplier(params: {
    dexName: string;
    assetSymbol: string;
  }): Promise<number> {
    const { dexName, assetSymbol } = params;

    try {
      // Get deployerFeeScale from perpDexs
      const perpDexs = await this.#getCachedPerpDexs();
      const dexInfo = perpDexs.find((dex) => dex?.name === dexName);
      const parsedScale = parseFloat(dexInfo?.deployerFeeScale ?? '');
      const deployerFeeScale = Number.isNaN(parsedScale)
        ? HIP3_FEE_CONFIG.DefaultDeployerFeeScale
        : parsedScale;

      // Get growthMode from meta for this specific asset
      const meta = await this.#getCachedMeta({ dexName });
      const fullAssetName = `${dexName}:${assetSymbol}`;
      const assetMeta = meta.universe.find(
        (univ) => (univ as ExtendedAssetMeta).name === fullAssetName,
      ) as ExtendedAssetMeta | undefined;
      const isGrowthMode = assetMeta?.growthMode === 'enabled';

      // Apply official formula
      const scaleIfHip3 =
        deployerFeeScale < 1 ? deployerFeeScale + 1 : deployerFeeScale * 2;
      const growthModeScale = isGrowthMode
        ? HIP3_FEE_CONFIG.GrowthModeScale
        : 1;

      const finalMultiplier = scaleIfHip3 * growthModeScale;

      this.#deps.debugLogger.log('HIP-3 Dynamic Fee Calculation', {
        dexName,
        assetSymbol,
        fullAssetName,
        deployerFeeScale,
        isGrowthMode,
        scaleIfHip3,
        growthModeScale,
        finalMultiplier,
      });

      return finalMultiplier;
    } catch (error) {
      this.#deps.debugLogger.log(
        'HIP-3 Fee Calculation Failed, using fallback',
        {
          dexName,
          assetSymbol,
          error: ensureError(
            error,
            'HyperLiquidProvider.calculateHip3FeeMultiplier',
          ).message,
        },
      );
      // Safe fallback: standard HIP-3 2x multiplier (no Growth Mode discount)
      return HIP3_FEE_CONFIG.DefaultDeployerFeeScale * 2;
    }
  }

  /**
   * Generate session cache key for user-specific caches
   * Format: "network:userAddress" (address normalized to lowercase)
   *
   * @param network - 'mainnet' or 'testnet'
   * @param userAddress - User's Ethereum address
   * @returns Cache key for session-based caches
   */
  #getCacheKey(network: string, userAddress: string): string {
    return `${network}:${userAddress.toLowerCase()}`;
  }

  #getApprovedBuilderKey(
    network: string,
    userAddress: string,
    builderAddress: string,
  ): string {
    return `${this.#getCacheKey(network, userAddress)}:${builderAddress.toLowerCase()}`;
  }

  /**
   * Fetch markets for a specific DEX with optional filtering
   * Uses session-based caching via getCachedMeta() - no TTL, cleared on disconnect
   *
   * @param params - The operation parameters.
   * @param params.dex - DEX name (null for main DEX).
   * @param params.skipFilters - If true, skip HIP-3 filtering (return all markets).
   * @param params.skipCache - If true, bypass cache and fetch fresh data.
   * @returns Array of MarketInfo objects.
   */
  async #fetchMarketsForDex(params: {
    dex: string | null;
    skipFilters?: boolean;
    skipCache?: boolean;
  }): Promise<MarketInfo[]> {
    const { dex, skipFilters = false, skipCache = false } = params;

    // Get raw meta response (uses session cache unless skipCache=true)
    const meta = await this.#getCachedMeta({ dexName: dex, skipCache });

    if (!meta.universe || !Array.isArray(meta.universe)) {
      this.#deps.debugLogger.log(
        `HyperLiquidProvider: Invalid universe data for DEX ${dex ?? 'main'}`,
      );
      return [];
    }

    // TAT-3304: Following the USDH sunset, only USDC-collateral HIP-3 DEXs
    // are supported for trading. Gate non-USDC-collateral DEXs out of market
    // discovery entirely (regardless of skipFilters) so their markets can
    // never be surfaced to trade, even via an allowlist entry naming the DEX.
    if (dex !== null && !(await this.#isUsdcCollateralDex(dex))) {
      this.#deps.debugLogger.log(
        'HyperLiquidProvider: Filtering out non-USDC-collateral HIP-3 DEX from market discovery',
        { dex },
      );
      return [];
    }

    // Transform to MarketInfo format
    const markets = meta.universe.map((asset) =>
      adaptMarketFromSDK(asset, meta.marginTables),
    );

    // Apply HIP-3 filtering on-demand (cheap array operation)
    // Skip filtering for main DEX (null) or if explicitly requested
    const filteredMarkets =
      skipFilters || dex === null
        ? markets
        : markets.filter((market) =>
            shouldIncludeMarket(
              market.name,
              dex,
              this.#hip3Enabled,
              this.#compiledAllowlistPatterns,
              this.#compiledBlocklistPatterns,
            ),
          );

    this.#deps.debugLogger.log('HyperLiquidProvider: Fetched markets for DEX', {
      dex: dex ?? 'main',
      marketCount: filteredMarkets.length,
      skipFilters,
      skipCache,
    });

    return filteredMarkets;
  }

  /**
   * Get USDC token ID from spot metadata
   * Returns format: "USDC:{hex_token_id}"
   * Caches result to avoid repeated API calls
   *
   * @returns A promise that resolves to the string result.
   */
  async #getUsdcTokenId(): Promise<string> {
    if (this.#cachedUsdcTokenId) {
      return this.#cachedUsdcTokenId;
    }

    const spotMeta = await this.#getCachedSpotMeta();

    const usdcToken = spotMeta.tokens.find((tok) => tok.name === 'USDC');
    if (!usdcToken) {
      throw new Error('USDC token not found in spot metadata');
    }

    this.#cachedUsdcTokenId = `USDC:${usdcToken.tokenId}`;
    this.#deps.debugLogger.log('HyperLiquidProvider: USDC token ID cached', {
      tokenId: this.#cachedUsdcTokenId,
    });

    return this.#cachedUsdcTokenId;
  }

  /**
   * Check if a HIP-3 DEX uses USDC as its collateral token
   *
   * TAT-3304: Following the USDH sunset, only USDC-collateral DEXs are
   * supported for trading. This gate filters non-USDC-collateral DEXs
   * (e.g. the now-sunset USDH) out of market discovery and blocks order
   * placement, replacing the previous USDH-specific auto-swap path.
   *
   * Fails closed: only returns true when the collateral token index
   * positively resolves to USDC against spot metadata. If the token can't
   * be resolved (e.g. missing/stale spot metadata), the DEX is treated as
   * non-USDC and gated out, since we can't otherwise verify the USDC-only
   * requirement. This only affects HIP-3 DEXs — main-DEX trading (dex ===
   * null) never calls this gate.
   *
   * @param dexName - The DEX identifier (empty string for main DEX).
   * @returns A promise that resolves to the boolean result.
   */
  async #isUsdcCollateralDex(dexName: string): Promise<boolean> {
    const meta = await this.#getCachedMeta({ dexName });
    const spotMeta = await this.#getCachedSpotMeta();

    const collateralToken = spotMeta.tokens.find(
      (tok: { index: number }) => tok.index === meta.collateralToken,
    );

    const isUsdc = collateralToken?.name === USDC_SYMBOL;

    this.#deps.debugLogger.log(
      'HyperLiquidProvider: Checked DEX collateral type',
      {
        dexName,
        collateralTokenIndex: meta.collateralToken,
        collateralTokenName: collateralToken?.name,
        isUsdc,
      },
    );

    return isUsdc;
  }

  /**
   * Build asset ID mapping from market metadata
   * Fetches metadata for feature-flag-enabled DEXs and builds a unified mapping
   * with DEX-prefixed keys for HIP-3 assets (e.g., "xyz:XYZ100" → assetId)
   *
   * Per HIP-3-IMPLEMENTATION.md:
   * - Main DEX: assetId = index (0, 1, 2, ...)
   * - HIP-3 DEX: assetId = BASE_ASSET_ID + (perpDexIndex × DEX_MULTIPLIER) + index
   *
   * This enables proper order routing - when placeOrder({ symbol: "xyz:XYZ100" }) is called,
   * the asset ID lookup succeeds and the order routes to the correct DEX.
   */
  async #buildAssetMapping(): Promise<void> {
    const lifecycleGeneration = this.#lifecycleGeneration;
    // Get feature-flag-validated DEXs to map (respects hip3Enabled and enabledDexs)
    let dexsToMap: (string | null)[];
    try {
      dexsToMap = await this.#getValidatedDexs();
    } catch (dexError) {
      // If getValidatedDexs fails, fall back to main DEX only to keep the provider
      // functional. Without this, a transient perpDexs() failure would permanently
      // brick #ensureReady via the cached rejected promise.
      // Do not update #dexDiscoveryCache here — leave state null
      // so #getValidatedDexs retries on the next call (same as #fetchValidatedDexsInternal).
      this.#deps.debugLogger.log(
        '[buildAssetMapping] getValidatedDexs failed, falling back to main DEX',
        { error: String(dexError) },
      );
      dexsToMap = [null];
    }

    // Local fallback only — never write [null] into #dexDiscoveryCache here.
    // That state is owned exclusively by #dexDiscoveryCache.update(); writing a
    // fallback here would prevent subsequent callers from retrying perpDexs().
    const allPerpDexs = this.#dexDiscoveryCache.state?.raw ?? [null];

    this.#deps.debugLogger.log(
      'HyperLiquidProvider: Starting asset mapping rebuild',
      {
        dexs: dexsToMap,
        previousMapSize: this.#symbolToAssetId.size,
        hip3Enabled: this.#hip3Enabled,
        allowlistMarkets: this.#allowlistMarkets,
        blocklistMarkets: this.#blocklistMarkets,
        timestamp: new Date().toISOString(),
      },
    );

    // Update subscription service with current feature flags
    // Extract HIP-3 DEX names (filter out null which represents main DEX)
    const enabledDexs = dexsToMap.filter((dex): dex is string => dex !== null);

    await this.#subscriptionService.updateFeatureFlags(
      this.#hip3Enabled,
      enabledDexs,
      this.#allowlistMarkets,
      this.#blocklistMarkets,
      !this.#hip3Enabled || Boolean(this.#dexDiscoveryCache.state?.validated),
    );
    this.#assertCacheWriteLifecycleCurrent(
      lifecycleGeneration,
      'Asset mapping rebuild',
    );

    // Fetch metadata for each DEX in parallel using metaAndAssetCtxs
    // Optimization: Check cache first - getMarketDataWithPrices may have already fetched
    // If not cached, fetch via metaAndAssetCtxs and populate cache for other methods
    const infoClient = this.#clientService.getInfoClient();
    const allMetas = await Promise.allSettled(
      dexsToMap.map((dex) => {
        // Check if already cached (e.g., by getMarketDataWithPrices running in parallel)
        const cachedMeta = this.#cachedMetaByDex.get(dex);
        if (cachedMeta) {
          this.#deps.debugLogger.log(
            `[buildAssetMapping] Using cached meta for ${dex ?? 'main'}`,
            { universeSize: cachedMeta.universe.length },
          );
          return Promise.resolve({
            dex,
            meta: cachedMeta,
            success: true as const,
          });
        }

        // Not cached, fetch and populate cache
        const dexParam = dex ?? undefined;
        return infoClient
          .metaAndAssetCtxs(dexParam ? { dex: dexParam } : undefined)
          .then((result) => {
            const meta = result?.[0] || null;
            const assetCtxs = result?.[1] || [];
            // Cache meta for later use by getCachedMeta
            if (meta?.universe) {
              this.#cacheDexMetadata({
                dex,
                meta,
                assetCtxs,
                lifecycleGeneration,
              });
            }
            return { dex, meta, success: true as const };
          })
          .catch((error) => {
            this.#deps.debugLogger.log(
              `HyperLiquidProvider: Failed to fetch metaAndAssetCtxs for DEX ${
                dex ?? 'main'
              }`,
              { error },
            );
            return { dex, meta: null, success: false as const };
          });
      }),
    );

    this.#assertCacheWriteLifecycleCurrent(
      lifecycleGeneration,
      'Asset mapping rebuild',
    );
    // Build mapping with DEX prefixes for HIP-3 DEXs using the utility function
    this.#symbolToAssetId.clear();
    let dexDiscoveryComplete = this.#dexDiscoveryCache.state !== null;

    allMetas.forEach((result) => {
      if (
        result.status === 'fulfilled' &&
        result.value.success &&
        result.value.meta
      ) {
        const { dex, meta } = result.value;

        // Validate that meta.universe exists and is an array
        if (!meta.universe || !Array.isArray(meta.universe)) {
          this.#deps.debugLogger.log(
            `HyperLiquidProvider: Skipping DEX ${
              dex ?? 'main'
            } - invalid or missing universe data`,
            {
              hasUniverse: Boolean(meta.universe),
              isArray: Array.isArray(meta.universe),
            },
          );
          dexDiscoveryComplete = false;
          return;
        }

        // Find perpDexIndex for this DEX in the perpDexs array
        // Main DEX (dex=null) is at index 0
        // HIP-3 DEXs are at indices 1, 2, 3, etc.
        const perpDexIndex = allPerpDexs.findIndex((entry) => {
          if (dex === null) {
            return entry === null; // Main DEX
          }
          return entry?.name === dex;
        });

        if (perpDexIndex === -1) {
          this.#deps.debugLogger.log(
            `HyperLiquidProvider: Could not find perpDexIndex for DEX ${
              dex ?? 'main'
            }`,
          );
          dexDiscoveryComplete = false;
          return;
        }

        // Use the utility function to build mapping for this DEX
        const { symbolToAssetId } = buildAssetMapping({
          metaUniverse: meta.universe,
          dex,
          perpDexIndex,
        });

        // Merge into provider's map
        symbolToAssetId.forEach((assetId, coin) => {
          this.#symbolToAssetId.set(coin, assetId);
        });
      } else {
        dexDiscoveryComplete = false;
      }
    });

    this.#dexDiscoveryComplete = dexDiscoveryComplete;

    const allKeys = Array.from(this.#symbolToAssetId.keys());
    const mainDexKeys = allKeys.filter((key) => !key.includes(':')).slice(0, 5);
    const hip3Keys = allKeys.filter((key) => key.includes(':')).slice(0, 10);

    this.#deps.debugLogger.log('HyperLiquidProvider: Asset mapping built', {
      totalAssets: this.#symbolToAssetId.size,
      dexCount: dexsToMap.length,
      mainDexSample: mainDexKeys,
      hip3Sample: hip3Keys,
    });
  }

  /**
   * Set user fee discount context for next operations
   * Used by PerpsController to apply MetaMask reward discounts
   *
   * @param discountBips - The discount in basis points (e.g., 550 = 5.5%)
   */
  setUserFeeDiscount(discountBips: number | undefined): void {
    this.#userFeeResolution = undefined;
    this.#userFeeDiscountBips = discountBips;

    this.#deps.debugLogger.log('HyperLiquid: Fee discount context updated', {
      discountBips,
      discountPercentage: discountBips ? discountBips / 100 : undefined,
      isActive: discountBips !== undefined,
    });
  }

  /**
   * Set the resolved fee and its attribution source for the next operation.
   *
   * @param resolution - Unified fee resolution, or undefined to clear it.
   */
  setUserFeeResolution(resolution: PerpsFeeResolution | undefined): void {
    this.#userFeeResolution = resolution;
    this.#userFeeDiscountBips = resolution?.discountBips;

    this.#deps.debugLogger.log('HyperLiquid: Fee resolution context updated', {
      source: resolution?.source,
      discountBips: resolution?.discountBips,
      isActive: resolution !== undefined,
    });
  }

  /**
   * Query user data across all enabled DEXs in parallel
   *
   * DRY helper for multi-DEX user data queries. Handles feature flag logic
   * and DEX iteration in one place. Uses cached getValidatedDexs() to avoid
   * redundant perpDexs() API calls.
   *
   * @param baseParams - Base parameters (e.g., { user: '0x...' })
   * @param queryFn - API method to call per DEX
   * @param resolvedDexs - Optional pre-resolved DEX list.
   * @returns Array of results per DEX with DEX identifier
   * @example
   * ```typescript
   * const results = await this.#queryUserDataAcrossDexs(
   *   { user: userAddress },
   *   (p) => infoClient.clearinghouseState(p)
   * );
   * ```
   */
  async #queryUserDataAcrossDexs<
    TParams extends Record<string, unknown>,
    TResult,
  >(
    baseParams: TParams,
    queryFn: (params: TParams & { dex?: string }) => Promise<TResult>,
    resolvedDexs?: (string | null)[],
  ): Promise<DexQueryResponse<TResult>> {
    const enabledDexs = resolvedDexs ?? (await this.#getValidatedDexs());

    const settledResults = await Promise.allSettled(
      enabledDexs.map(async (dex) => {
        const params = dex
          ? ({ ...baseParams, dex } as TParams & { dex: string })
          : (baseParams as TParams & { dex?: string });
        return queryFn(params);
      }),
    );

    const results: DexQueryResult<TResult>[] = [];
    const failedDexs: DexQueryResponse<TResult>['failedDexs'] = [];

    settledResults.forEach((result, index) => {
      const dex = enabledDexs[index];
      if (result.status === 'fulfilled') {
        results.push({ dex, data: result.value });
        return;
      }

      failedDexs.push({
        dex,
        error: ensureError(
          result.reason,
          'HyperLiquidProvider.queryUserDataAcrossDexs',
        ),
      });
    });

    return { results, failedDexs };
  }

  /**
   * Map HyperLiquid API errors to standardized PERPS_ERROR_CODES
   *
   * @param error - The error that occurred.
   * @returns The result of the operation.
   */
  #mapError(error: unknown): Error {
    return normalizeHyperLiquidError(error);
  }

  /**
   * Map a rejection the venue reported in a status entry rather than threw,
   * handling a rejected agent the way a thrown rejection is.
   *
   * @param message - The status entry's error.
   * @param answer - The venue answer with the entry.
   * @param accountContext - Account and network that authorized the write.
   * @returns The mapped error.
   */
  async #mapStatusError(
    message: string,
    answer: unknown,
    accountContext?: AccountSupportContext,
  ): Promise<Error> {
    const error = createStatusError(message, answer);
    if (accountContext) {
      this.#recordUnsupportedAccountFromError(error, accountContext);
    }
    return (await this.#classifySignerFailure(error)) ?? this.#mapError(error);
  }

  /**
   * The signer failure a venue reported in cancel status entries rather than
   * threw. One signature covers the whole request, so it is classified (and
   * reported to the host) once for all its entries.
   *
   * @param statuses - The status entries.
   * @param answer - The venue answer with the entries.
   * @returns `KEYRING_LOCKED` for a signer failure, else undefined.
   */
  async #classifyStatusSignerFailure(
    statuses: unknown[],
    answer: unknown,
  ): Promise<Error | undefined> {
    for (const status of statuses) {
      if (isStatusObject(status) && typeof status.error === 'string') {
        const signerFailure = await this.#classifySignerFailure(
          createStatusError(status.error, answer),
        );
        if (signerFailure) {
          return signerFailure;
        }
      }
    }
    return undefined;
  }

  /**
   * Get error context for logging with searchable tags and context.
   * Enables Sentry dashboard filtering by feature, provider, and network.
   *
   * @param method - The method name where the error occurred
   * @param extra - Optional additional context fields (becomes searchable context data)
   * @param errorTags - Optional bounded tags used by error dashboards
   * @returns LoggerErrorOptions with tags (searchable) and context (searchable)
   * @private
   * @example
   * this.#deps.logger.error(error, this.#getErrorContext('placeOrder', { symbol: 'BTC', orderType: 'limit' }));
   * // Creates searchable tags: feature:perps, provider:hyperliquid, network:mainnet
   * // Creates searchable context: perps_provider.method:placeOrder, perps_provider.symbol:BTC, perps_provider.orderType:limit
   */
  #getErrorContext(
    method: string,
    extra?: Record<string, unknown>,
    errorTags?: PerpsErrorTags,
  ): PerpsLoggerOptions {
    return createPerpsErrorContext({
      contextName: 'HyperLiquidProvider',
      method,
      provider: this.protocolId,
      network: this.#clientService.isTestnetMode() ? 'testnet' : 'mainnet',
      errorTags,
      data: extra,
    });
  }

  #isMappedAccountModeExchangeError(error: Error): boolean {
    return (
      error.message === PERPS_ERROR_CODES.EXCHANGE_MULTI_SIG_REQUIRED ||
      error.message === PERPS_ERROR_CODES.EXCHANGE_INVALID_NONCE
    );
  }

  async #getTradingErrorContext(
    method: string,
    error: Error,
    extra?: Record<string, unknown>,
    errorTags?: PerpsErrorTags,
  ): Promise<{
    tags?: Record<string, string | number>;
    context?: { name: string; data: Record<string, unknown> };
    extras?: Record<string, unknown>;
  }> {
    const contextExtra = { ...extra };
    if (this.#isMappedAccountModeExchangeError(error)) {
      try {
        const userAddress =
          await this.#walletService.getUserAddressWithDefault();
        const abstractionMode =
          this.#subscriptionService.getCachedAbstractionMode(userAddress);
        if (abstractionMode) {
          contextExtra[PERPS_EVENT_PROPERTY.ABSTRACTION_MODE] = abstractionMode;
        }
      } catch {
        // Best-effort context enrichment only.
      }
    }
    return this.#getErrorContext(method, contextExtra, errorTags);
  }

  /**
   * Get supported deposit routes with complete asset and routing information
   *
   * @param params - The operation parameters.
   * @returns The result of the operation.
   */
  getDepositRoutes(params?: GetSupportedPathsParams): AssetRoute[] {
    const isTestnet = params?.isTestnet ?? this.#clientService.isTestnetMode();
    const supportedAssets = getSupportedPaths({ ...params, isTestnet });
    const bridgeInfo = getBridgeInfo(isTestnet);

    return supportedAssets.map((assetId) => ({
      assetId,
      chainId: bridgeInfo.chainId,
      contractAddress: bridgeInfo.contractAddress,
      constraints: {
        minAmount: WITHDRAWAL_CONSTANTS.DefaultMinAmount,
        estimatedMinutes: HYPERLIQUID_WITHDRAWAL_MINUTES,
        fees: {
          fixed: WITHDRAWAL_CONSTANTS.DefaultFeeAmount,
          token: WITHDRAWAL_CONSTANTS.DefaultFeeToken,
        },
      },
    }));
  }

  /**
   * Get supported withdrawal routes with complete asset and routing information
   *
   * @param params - The operation parameters.
   * @returns The result of the operation.
   */
  getWithdrawalRoutes(params?: GetSupportedPathsParams): AssetRoute[] {
    // For HyperLiquid, withdrawal routes are the same as deposit routes
    return this.getDepositRoutes(params);
  }

  /**
   * Check current builder fee approval for the user
   *
   * @param builder - Builder address to query.
   * @param userAddress - Account whose approval should be queried.
   * @returns Current max fee rate or null if not approved
   */
  async #checkBuilderFeeApproval(
    builder: string,
    userAddress: string,
  ): Promise<number | null> {
    const infoClient = this.#clientService.getInfoClient({ useHttp: true });

    return infoClient.maxBuilderFee({
      user: userAddress,
      builder,
    });
  }

  /**
   * Ensure builder fee is approved for MetaMask
   * Called once during initialization (ensureReady) to set up builder fee for the session
   * Uses session cache to avoid redundant API calls until disconnect/reconnect
   *
   * Cache semantics: Uses GLOBAL cache to persist across provider reconnections
   * This prevents repeated signing requests for hardware wallets.
   *
   * Note: This is network-specific - testnet and mainnet have separate builder fee states
   *
   * @param params - Builder fee setup context.
   * @param params.network - HyperLiquid network for the approval.
   * @param params.userAddress - Account that owns the approval.
   * @param params.builderAddress - Builder address being approved.
   * @param accountContext - Account/network/lifecycle captured by the action
   * that is allowed to authorize this approval.
   */
  async #ensureBuilderFeeApproval(
    params: BuilderFeeSetupContext,
    accountContext?: AccountSupportContext,
  ): Promise<void> {
    const lifecycleGeneration =
      accountContext?.lifecycleGeneration ?? this.#lifecycleGeneration;
    const { network, userAddress, builderAddress } = params;
    const supportContext: AccountSupportContext = accountContext ?? {
      lifecycleGeneration,
      network,
      userAddress,
    };
    this.#assertProviderLifecycleCurrent(
      lifecycleGeneration,
      'Builder fee approval',
    );
    const cacheKey = this.#getCacheKey(network, userAddress);

    // Check GLOBAL cache first to avoid repeated signing requests across reconnections
    // This is CRITICAL for hardware wallets to prevent repeated signing prompts
    // while browsing.
    const globalCached = PerpsSigningCache.getBuilderFee(network, userAddress);
    if (globalCached?.attempted && globalCached?.success) {
      this.#deps.debugLogger.log(
        '[ensureBuilderFeeApproval] Using global cache (prevents hardware wallet prompt spam)',
        { network, success: globalCached.success },
      );
      this.#builderFeeCheckCache.set(cacheKey, true);
      this.#approvedBuilderAddresses.add(
        this.#getApprovedBuilderKey(network, userAddress, builderAddress),
      );
      return;
    }

    // Check if another provider instance is currently attempting this operation
    const inFlightPromise = PerpsSigningCache.isInFlight(
      'builderFee',
      network,
      userAddress,
    );
    if (inFlightPromise) {
      this.#deps.debugLogger.log(
        '[ensureBuilderFeeApproval] Global in-flight, waiting...',
        { network },
      );
      await inFlightPromise;
      const completedApproval = PerpsSigningCache.getBuilderFee(
        network,
        userAddress,
      );
      if (completedApproval?.attempted && completedApproval.success) {
        this.#builderFeeCheckCache.set(cacheKey, true);
        this.#approvedBuilderAddresses.add(
          this.#getApprovedBuilderKey(network, userAddress, builderAddress),
        );
      }
      return;
    }

    // Set global in-flight lock
    const completeInFlight = PerpsSigningCache.setInFlight(
      'builderFee',
      network,
      userAddress,
    );

    try {
      // Re-check cache after acquiring lock
      const recheckCache = PerpsSigningCache.getBuilderFee(
        network,
        userAddress,
      );
      if (recheckCache?.attempted && recheckCache?.success) {
        this.#deps.debugLogger.log(
          '[ensureBuilderFeeApproval] Completed by another provider',
          { network },
        );
        this.#builderFeeCheckCache.set(cacheKey, true);
        this.#approvedBuilderAddresses.add(
          this.#getApprovedBuilderKey(network, userAddress, builderAddress),
        );
        completeInFlight();
        return;
      }

      const { isApproved, requiredDecimal } = await this.#checkBuilderFeeStatus(
        builderAddress,
        userAddress,
      );
      if (accountContext) {
        await this.#assertNoKnownUnsupportedAccount(
          accountContext,
          'Builder fee approval lookup',
        );
      } else {
        this.#assertProviderLifecycleCurrent(
          lifecycleGeneration,
          'Builder fee approval',
        );
      }

      if (isApproved) {
        // User already has approval on-chain
        PerpsSigningCache.setBuilderFee(network, userAddress, {
          attempted: true,
          success: true,
        });
        this.#builderFeeCheckCache.set(cacheKey, true);
        this.#approvedBuilderAddresses.add(
          this.#getApprovedBuilderKey(network, userAddress, builderAddress),
        );

        this.#deps.debugLogger.log(
          '[ensureBuilderFeeApproval] Already approved on-chain',
          { network },
        );
      } else {
        this.#deps.debugLogger.log(
          '[ensureBuilderFeeApproval] Approval required (will show signing request)',
          { builder: builderAddress, requiredDecimal },
        );

        if (accountContext) {
          await this.#assertNoKnownUnsupportedAccount(
            accountContext,
            'Builder fee approval',
          );
        }
        const exchangeClient = this.#getAccountGuardedExchangeClient(
          supportContext,
          'Builder fee approval dispatch',
        );
        const maxFeeRate = BUILDER_FEE_CONFIG.MaxFeeRate;

        const approvalResult = await exchangeClient.approveBuilderFee({
          builder: builderAddress,
          maxFeeRate,
        });
        if (approvalResult.status !== 'ok') {
          const approvalError = new Error(
            `Builder fee approval failed: ${JSON.stringify(approvalResult)}`,
          );
          this.#recordUnsupportedAccountFromError(
            approvalError,
            supportContext,
          );
          throw approvalError;
        }

        // Verify approval was successful before caching
        const afterApprovalDecimal = await this.#checkBuilderFeeApproval(
          builderAddress,
          userAddress,
        );

        if (
          afterApprovalDecimal === null ||
          afterApprovalDecimal < requiredDecimal
        ) {
          throw new Error(
            '[HyperLiquidProvider] Builder fee approval verification failed',
          );
        }

        // The approval is already confirmed on-chain. Preserve that fact for
        // the next provider lifecycle even if this instance became stale while
        // the approval request was in flight.
        PerpsSigningCache.setBuilderFee(network, userAddress, {
          attempted: true,
          success: true,
        });
        this.#assertProviderLifecycleCurrent(
          lifecycleGeneration,
          'Builder fee approval',
        );

        // Cache success in the current instance after the lifecycle check.
        this.#builderFeeCheckCache.set(cacheKey, true);
        this.#approvedBuilderAddresses.add(
          this.#getApprovedBuilderKey(network, userAddress, builderAddress),
        );

        this.#deps.debugLogger.log(
          '[ensureBuilderFeeApproval] Approval successful',
          {
            builder: builderAddress,
            maxFeeRate,
          },
        );
      }
      completeInFlight();
    } catch (error) {
      this.#recordUnsupportedAccountFromError(error, supportContext);
      if (
        getHyperLiquidWriteGuardCode(error) ===
        PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE
      ) {
        completeInFlight();
        return;
      }

      // HyperLiquid wraps wallet signing failures and preserves KEYRING_LOCKED
      // in `cause`, so classify the full chain and leave retry caches empty.
      // The caller reports it as retryable.
      if (isKeyringLockedError(error)) {
        this.#deps.debugLogger.log(
          '[ensureBuilderFeeApproval] Keyring locked, will retry later',
        );
        completeInFlight();
        throw error;
      }

      // Record failure — will be retried on next trading operation
      PerpsSigningCache.setBuilderFee(network, userAddress, {
        attempted: true,
        success: false,
      });

      this.#deps.debugLogger.log(
        '[ensureBuilderFeeApproval] Failed, will retry on next trading operation',
        {
          network,
          error: ensureError(
            error,
            'HyperLiquidProvider.ensureBuilderFeeApproval',
          ).message,
        },
      );

      completeInFlight();
      throw error;
    }
  }

  /**
   * Approve the dedicated subscription builder outside order submission.
   * Failure is non-blocking: order construction will use the ordinary builder
   * at the standard fee until a later approval succeeds.
   *
   * @deprecated ADR 0064 replaced the dedicated subscription builder with cloid
   * marking on the standard builder, so nothing reads this approval any more —
   * {@link #getBuilderOrderContext} never selects the subscription builder
   * address. The approval machinery is kept intact, unreachable, so the
   * previous design can be restored cheaply if cloid marking does not hold up
   * in shadow mode; remove it, the builder-address config, and
   * {@link #getSubscriptionBuilderAddress} once it does.
   * @returns Whether the builder is approved for the current account.
   */
  async approveSubscriptionBuilderFee(): Promise<boolean> {
    const approvalEpoch = this.#subscriptionBuilderApprovalEpoch;
    await this.#ensureClientsInitialized();
    if (approvalEpoch !== this.#subscriptionBuilderApprovalEpoch) {
      return false;
    }
    const isTestnet = this.#clientService.isTestnetMode();
    const network = isTestnet ? 'testnet' : 'mainnet';
    const builderAddress = this.#getSubscriptionBuilderAddress(isTestnet);
    if (!builderAddress) {
      return false;
    }
    const userAddress = await this.#walletService.getUserAddressWithDefault();
    const key = this.#getApprovedBuilderKey(
      network,
      userAddress,
      builderAddress,
    );
    if (this.#approvedBuilderAddresses.has(key)) {
      return true;
    }

    const pending = this.#pendingBuilderFeeApprovals.get(key);
    if (pending) {
      try {
        await pending;
        return this.#approvedBuilderAddresses.has(key);
      } catch (error) {
        this.#deps.debugLogger.log(
          'HyperLiquidProvider: Subscription builder approval unavailable',
          error,
        );
        return false;
      }
    }

    const approval = (async (): Promise<void> => {
      const currentApproval = await this.#checkBuilderFeeApproval(
        builderAddress,
        userAddress,
      );
      if (approvalEpoch !== this.#subscriptionBuilderApprovalEpoch) {
        return;
      }
      if (
        currentApproval !== null &&
        currentApproval >= BUILDER_FEE_CONFIG.MaxFeeDecimal
      ) {
        this.#approvedBuilderAddresses.add(key);
        return;
      }

      // Pin support to the account the approval was keyed for.
      const accountContext = await this.#assertAccountSupported({
        lifecycleGeneration: this.#lifecycleGeneration,
        network,
        userAddress,
      });
      const exchangeClient = this.#getAccountGuardedExchangeClient(
        accountContext,
        'Subscription builder approval',
      );
      try {
        await exchangeClient.approveBuilderFee({
          builder: builderAddress,
          maxFeeRate: BUILDER_FEE_CONFIG.MaxFeeRate,
        });
      } catch (error) {
        this.#recordUnsupportedAccountFromError(error, accountContext);
        throw error;
      }
      if (approvalEpoch !== this.#subscriptionBuilderApprovalEpoch) {
        return;
      }
      const afterApproval = await this.#checkBuilderFeeApproval(
        builderAddress,
        userAddress,
      );
      if (approvalEpoch !== this.#subscriptionBuilderApprovalEpoch) {
        return;
      }
      if (
        afterApproval === null ||
        afterApproval < BUILDER_FEE_CONFIG.MaxFeeDecimal
      ) {
        throw new Error(
          '[HyperLiquidProvider] Subscription builder approval verification failed',
        );
      }
      this.#approvedBuilderAddresses.add(key);
    })();
    this.#pendingBuilderFeeApprovals.set(key, approval);

    try {
      await approval;
      return this.#approvedBuilderAddresses.has(key);
    } catch (error) {
      this.#deps.debugLogger.log(
        'HyperLiquidProvider: Subscription builder approval unavailable',
        error,
      );
      return false;
    } finally {
      if (this.#pendingBuilderFeeApprovals.get(key) === approval) {
        this.#pendingBuilderFeeApprovals.delete(key);
      }
    }
  }

  /**
   * Check if builder fee is approved for the current user
   *
   * @param builderAddress - Builder address to query.
   * @param userAddress - Account whose approval should be queried.
   * @returns Object with approval status and current rate
   */
  async #checkBuilderFeeStatus(
    builderAddress: string,
    userAddress: string,
  ): Promise<{
    isApproved: boolean;
    currentRate: number | null;
    requiredDecimal: number;
  }> {
    const currentApproval = await this.#checkBuilderFeeApproval(
      builderAddress,
      userAddress,
    );
    const requiredDecimal = BUILDER_FEE_CONFIG.MaxFeeDecimal;

    return {
      isApproved:
        currentApproval !== null && currentApproval >= requiredDecimal,
      currentRate: currentApproval,
      requiredDecimal,
    };
  }

  /**
   * Get available balance for a specific DEX
   *
   * @param params - Balance query parameters
   * @param params.dex - DEX name (null = main, 'xyz' = HIP-3)
   * @returns Available balance in USDC
   * @private
   */
  async #getBalanceForDex(params: { dex: string | null }): Promise<number> {
    const { dex } = params;
    const userAddress = await this.#walletService.getUserAddressWithDefault();
    const infoClient = this.#clientService.getInfoClient();

    const queryParams = dex
      ? { user: userAddress, dex }
      : { user: userAddress };

    const accountState = await infoClient.clearinghouseState(queryParams);
    const adapted = adaptAccountStateFromSDK(accountState);
    return parseFloat(adapted.withdrawableBalance);
  }

  /**
   * Find source DEX with sufficient balance for transfer
   * Strategy: Prefer main DEX → other HIP-3 DEXs
   *
   * @param params - Source search parameters
   * @param params.targetDex - Target DEX name
   * @param params.requiredAmount - Required balance shortfall
   * @returns Source DEX info or null if insufficient funds
   * @private
   */
  async #findSourceDexWithBalance(params: {
    targetDex: string;
    requiredAmount: number;
  }): Promise<{ sourceDex: string; available: number } | null> {
    const { targetDex, requiredAmount } = params;

    // Try main DEX first
    try {
      const mainBalance = await this.#getBalanceForDex({ dex: null });
      if (mainBalance >= requiredAmount) {
        return { sourceDex: '', available: mainBalance };
      }
    } catch (error) {
      this.#deps.debugLogger.log('Could not fetch main DEX balance', { error });
    }

    // Try other HIP-3 DEXs
    // Get all available DEXs from cache (includes all HIP-3 DEXs since we no longer filter)
    const availableDexs =
      this.#dexDiscoveryCache.state?.validated?.filter(
        (dex): dex is string => dex !== null,
      ) ?? [];
    for (const dex of availableDexs) {
      if (dex === targetDex) {
        continue;
      }

      try {
        const balance = await this.#getBalanceForDex({ dex });
        if (balance >= requiredAmount) {
          return { sourceDex: dex, available: balance };
        }
      } catch (error) {
        this.#deps.debugLogger.log(`Could not fetch balance for DEX ${dex}`, {
          error,
        });
      }
    }

    return null;
  }

  /**
   * Auto-transfer funds for HIP-3 orders when insufficient balance
   * Only called for HIP-3 markets (not main DEX)
   *
   * @param params - Transfer parameters
   * @param params.targetDex - HIP-3 DEX name (e.g., 'xyz')
   * @param params.requiredMargin - Required margin with buffer
   * @param params.accountContext - Account/network/lifecycle captured by the
   * order that may authorize a transfer.
   * @returns Transfer info for rollback, or null if no transfer needed
   * @private
   */
  async #autoTransferForHip3Order(params: {
    targetDex: string;
    requiredMargin: number;
    accountContext?: AccountSupportContext;
  }): Promise<{ amount: number; sourceDex: string } | null> {
    const { targetDex, requiredMargin, accountContext } = params;

    // Check target DEX balance
    const targetBalance = await this.#getBalanceForDex({ dex: targetDex });

    this.#deps.debugLogger.log('HyperLiquidProvider: HIP-3 balance check', {
      targetDex,
      targetBalance: targetBalance.toFixed(2),
      requiredMargin: requiredMargin.toFixed(2),
      shortfall: Math.max(0, requiredMargin - targetBalance).toFixed(2),
    });

    // Sufficient balance - no transfer needed
    if (targetBalance >= requiredMargin) {
      return null;
    }

    // Calculate shortfall and find source
    const shortfall = requiredMargin - targetBalance;
    const source = await this.#findSourceDexWithBalance({
      targetDex,
      requiredAmount: shortfall,
    });

    if (!source) {
      throw new Error(
        `Insufficient balance for HIP-3 order. Required: ${requiredMargin.toFixed(
          2,
        )} USDC on ${targetDex} DEX, Available: ${targetBalance.toFixed(
          2,
        )} USDC. Please transfer funds to ${targetDex} DEX.`,
      );
    }

    // Execute transfer
    const transferAmount = Math.min(shortfall, source.available).toFixed(
      USDC_DECIMALS,
    );

    this.#deps.debugLogger.log(
      'HyperLiquidProvider: Executing HIP-3 auto-transfer',
      {
        from: source.sourceDex || 'main',
        to: targetDex,
        amount: transferAmount,
      },
    );

    const transferParams = {
      sourceDex: source.sourceDex,
      destinationDex: targetDex,
      amount: transferAmount,
    };
    const result = accountContext
      ? await this.#transferBetweenDexsForContext(
          transferParams,
          accountContext,
        )
      : await this.transferBetweenDexs(transferParams);

    if (!result.success) {
      // Preserve stable account/signer outcomes that callers handle directly.
      if (
        result.error === PERPS_ERROR_CODES.KEYRING_LOCKED ||
        result.error === PERPS_ERROR_CODES.EXCHANGE_MULTI_SIG_REQUIRED
      ) {
        throw new Error(result.error);
      }
      throw new Error(
        `Auto-transfer failed: ${result.error ?? 'Unknown error'}`,
      );
    }

    this.#deps.debugLogger.log(
      '✅ HyperLiquidProvider: HIP-3 auto-transfer complete',
      {
        amount: transferAmount,
        from: source.sourceDex || 'main',
        to: targetDex,
      },
    );

    return {
      amount: parseFloat(transferAmount),
      sourceDex: source.sourceDex,
    };
  }

  /**
   * Auto-transfer freed margin back to main DEX after closing a HIP-3 position
   *
   * This method transfers the margin released from closing a position back to
   * the main DEX to prevent balance fragmentation across HIP-3 DEXs.
   *
   * Design: Non-blocking operation - failures are logged but don't affect the
   * position close operation. Extensible for future configuration options.
   *
   * @param params - Transfer configuration
   * @param params.sourceDex - HIP-3 DEX name to transfer from
   * @param params.freedMargin - Amount of margin released from position close
   * @param params.transferAll - (Future) Transfer all available balance instead
   * @param params.skipTransfer - (Future) Skip auto-transfer if disabled
   * @param params.accountContext - Original action context to preserve across
   * the balance read and transfer.
   * @returns Transfer info if successful, null if skipped/failed
   * @private
   */
  async #autoTransferBackAfterClose(params: {
    sourceDex: string;
    freedMargin: number;
    transferAll?: boolean;
    skipTransfer?: boolean;
    accountContext?: AccountSupportContext;
  }): Promise<{ amount: number; destinationDex: string } | null> {
    const {
      sourceDex,
      freedMargin,
      transferAll = false,
      skipTransfer = false,
      accountContext,
    } = params;

    // Future: Check user preference to skip auto-transfer
    if (skipTransfer) {
      this.#deps.debugLogger.log(
        'Auto-transfer back skipped (disabled by config)',
      );
      return null;
    }

    try {
      this.#deps.debugLogger.log('Attempting auto-transfer back to main DEX', {
        sourceDex,
        freedMargin: freedMargin.toFixed(2),
        transferAll,
      });

      // Get current balance on HIP-3 DEX
      const sourceBalance = await this.#getBalanceForDex({ dex: sourceDex });

      if (sourceBalance <= 0) {
        this.#deps.debugLogger.log('No balance to transfer back', {
          sourceBalance,
        });
        return null;
      }

      // Determine transfer amount
      const transferAmount = transferAll
        ? sourceBalance
        : Math.min(freedMargin, sourceBalance);

      if (transferAmount <= 0) {
        this.#deps.debugLogger.log('Transfer amount too small', {
          transferAmount,
        });
        return null;
      }

      this.#deps.debugLogger.log('Transferring back to main DEX', {
        amount: transferAmount.toFixed(USDC_DECIMALS),
        from: sourceDex,
        to: 'main',
      });

      // Execute transfer back to main DEX (empty string '' represents main DEX)
      const transferParams = {
        sourceDex,
        destinationDex: '',
        amount: transferAmount.toFixed(USDC_DECIMALS),
      };
      const result = accountContext
        ? await this.#transferBetweenDexsForContext(
            transferParams,
            accountContext,
          )
        : await this.transferBetweenDexs(transferParams);

      if (!result.success) {
        this.#deps.debugLogger.log('❌ Auto-transfer back failed', {
          error: result.error,
        });
        return null;
      }

      this.#deps.debugLogger.log('✅ Auto-transfer back successful', {
        amount: transferAmount.toFixed(USDC_DECIMALS),
        from: sourceDex,
        to: 'main',
      });

      return {
        amount: transferAmount,
        destinationDex: '',
      };
    } catch (error) {
      // Non-blocking: Log error but don't throw
      this.#deps.debugLogger.log('❌ Auto-transfer back exception', {
        error,
        sourceDex,
        freedMargin,
      });
      return null;
    }
  }

  /**
   * Calculate required margin for HIP-3 order based on existing position
   * Handles three scenarios:
   * 1. Increasing an isolated position - requires TOTAL margin (temporary over-funding)
   * 2. Increasing a Cross position - requires the new order's margin plus any
   * shortfall from re-margining the existing position at the order's leverage
   * 3. Reducing/flipping a position, or opening a new one - requires margin for
   * new order only
   *
   * @param params - The operation parameters.
   * @param params.symbol - The trading pair symbol.
   * @param params.dexName - The DEX identifier (empty string for main DEX).
   * @param params.positionSize - The position size value.
   * @param params.orderPrice - The order price value.
   * @param params.leverage - The leverage multiplier.
   * @param params.isBuy - Whether this is a buy order.
   * @private
   * @returns The result of the operation.
   */
  async #calculateHip3RequiredMargin(params: {
    symbol: string;
    dexName: string;
    positionSize: number;
    orderPrice: number;
    leverage: number;
    isBuy: boolean;
  }): Promise<number> {
    const { symbol, dexName, positionSize, orderPrice, leverage, isBuy } =
      params;

    // Use the same target-DEX freshness policy as position-management actions;
    // a stale aggregate can over- or under-fund the temporary HIP-3 transfer.
    const positions = await this.#getPositionsForOperation(dexName);
    const existingPosition = positions.find((pos) => pos.symbol === symbol);

    let requiredMarginWithBuffer: number;

    // HyperLiquid validates isolated margin by checking if available balance >= TOTAL position margin
    // When increasing a position, we need to ensure enough funds are available for the TOTAL combined size.
    // A Cross position's margin already sits in the DEX's cross balance, but
    // the order's leverage applies to the whole position, so a lower leverage
    // raises the existing size's requirement too.
    if (existingPosition) {
      const existingIsLong = parseFloat(existingPosition.size) > 0;
      const orderIsLong = isBuy;
      const isIncrease = existingIsLong === orderIsLong;

      if (isIncrease && existingPosition.leverage.type === 'cross') {
        // Increasing a Cross position - the venue re-margins the existing size
        // at the new leverage. Fund the new order plus any shortfall against
        // the margin the position already holds (none when leverage is kept or raised).
        const newOrderMargin = (positionSize * orderPrice) / leverage;
        const existingMargin = parseFloat(existingPosition.marginUsed);
        const existingRequiredMargin =
          parseFloat(existingPosition.positionValue) / leverage;
        const existingShortfall = Math.max(
          0,
          existingRequiredMargin - existingMargin,
        );
        requiredMarginWithBuffer =
          (newOrderMargin + existingShortfall) *
          HIP3_MARGIN_CONFIG.BufferMultiplier;

        this.#deps.debugLogger.log(
          'HyperLiquidProvider: HIP-3 margin calculation (Cross increase)',
          {
            symbol,
            dex: dexName,
            leverage,
            newOrderMargin: newOrderMargin.toFixed(2),
            existingMargin: existingMargin.toFixed(2),
            existingRequiredMargin: existingRequiredMargin.toFixed(2),
            requiredMarginWithBuffer: requiredMarginWithBuffer.toFixed(2),
          },
        );
      } else if (isIncrease) {
        // Increasing position - HyperLiquid validates spendableBalance >= totalRequiredMargin
        // BEFORE reallocating existing locked margin. Must transfer TOTAL margin temporarily.
        const existingSize = Math.abs(parseFloat(existingPosition.size));
        const existingMargin = parseFloat(existingPosition.marginUsed);
        const totalSize = existingSize + positionSize;
        const totalNotionalValue = totalSize * orderPrice;
        const totalRequiredMargin = totalNotionalValue / leverage;

        // Accept temporary over-funding - excess will be reclaimed after order succeeds
        requiredMarginWithBuffer =
          totalRequiredMargin * HIP3_MARGIN_CONFIG.BufferMultiplier;

        this.#deps.debugLogger.log(
          'HyperLiquidProvider: HIP-3 margin calculation (TOTAL margin - temporary over-funding)',
          {
            symbol,
            dex: dexName,
            existingSize: existingSize.toFixed(4),
            existingMargin: existingMargin.toFixed(2),
            newSize: positionSize.toFixed(4),
            totalSize: totalSize.toFixed(4),
            totalNotionalValue: totalNotionalValue.toFixed(2),
            leverage,
            totalRequiredMargin: totalRequiredMargin.toFixed(2),
            requiredMarginWithBuffer: requiredMarginWithBuffer.toFixed(2),
            note: 'Transferring TOTAL margin (HyperLiquid validates before reallocation). Will auto-rebalance excess after success.',
          },
        );
      } else {
        // Reducing or flipping position - just need margin for new order
        const notionalValue = positionSize * orderPrice;
        const requiredMargin = notionalValue / leverage;
        requiredMarginWithBuffer =
          requiredMargin * HIP3_MARGIN_CONFIG.BufferMultiplier;

        this.#deps.debugLogger.log(
          'HyperLiquidProvider: HIP-3 margin calculation (new order margin only)',
          {
            symbol,
            dex: dexName,
            marginMode: existingPosition.leverage.type,
            notionalValue: notionalValue.toFixed(2),
            leverage,
            requiredMargin: requiredMargin.toFixed(2),
            requiredMarginWithBuffer: requiredMarginWithBuffer.toFixed(2),
          },
        );
      }
    } else {
      // No existing position - just need margin for this order
      const notionalValue = positionSize * orderPrice;
      const requiredMargin = notionalValue / leverage;
      requiredMarginWithBuffer =
        requiredMargin * HIP3_MARGIN_CONFIG.BufferMultiplier;

      this.#deps.debugLogger.log(
        'HyperLiquidProvider: HIP-3 margin calculation (new position)',
        {
          symbol,
          dex: dexName,
          notionalValue: notionalValue.toFixed(2),
          leverage,
          requiredMargin: requiredMargin.toFixed(2),
          requiredMarginWithBuffer: requiredMarginWithBuffer.toFixed(2),
        },
      );
    }

    return requiredMarginWithBuffer;
  }

  /**
   * Handle post-order balance check and auto-rebalance for HIP-3 orders
   * After a successful order, checks available balance and transfers excess back to main DEX
   * Does not throw errors - logs them for monitoring
   *
   * @param params - The operation parameters.
   * @param params.dexName - The DEX identifier (empty string for main DEX).
   * @param params.transferInfo - The transfer information.
   * @param params.transferInfo.amount - The amount value.
   * @param params.transferInfo.sourceDex - The source DEX for the transfer.
   * @param params.accountContext - Original action context for any rebalance.
   * @returns Whether the balance check and any required transfer succeeded.
   * @private
   */
  async #handleHip3PostOrderRebalance(
    params: Hip3TransferContext,
  ): Promise<boolean> {
    const { accountContext, dexName, transferInfo } = params;

    try {
      const postOrderBalance = await this.#getBalanceForDex({ dex: dexName });
      const transferredAmount = transferInfo.amount;
      const leftoverAmount = postOrderBalance;
      const leftoverPercentage =
        transferredAmount > 0 ? (leftoverAmount / transferredAmount) * 100 : 0;

      this.#deps.debugLogger.log(
        '✅ HyperLiquidProvider: Order succeeded - post-order balance',
        {
          dex: dexName,
          transferredAmount: transferredAmount.toFixed(2),
          availableAfterOrder: leftoverAmount.toFixed(2),
          leftoverPercentage: `${leftoverPercentage.toFixed(2)}%`,
        },
      );

      // Auto-rebalance: Reclaim excess funds back to main DEX
      const desiredBuffer = HIP3_MARGIN_CONFIG.RebalanceDesiredBuffer;
      const excessAmount = calculateHip3RebalanceAmount({ postOrderBalance });

      if (excessAmount > 0) {
        try {
          this.#deps.debugLogger.log(
            '🔄 HyperLiquidProvider: Auto-rebalancing excess margin back to main DEX',
            {
              dex: dexName,
              spendableBalance: postOrderBalance.toFixed(2),
              desiredBuffer: desiredBuffer.toFixed(2),
              excessAmount: excessAmount.toFixed(2),
              destinationDex: transferInfo.sourceDex,
            },
          );

          const transferResult = await this.#transferBetweenDexsForCleanup(
            {
              sourceDex: dexName,
              destinationDex: transferInfo.sourceDex,
              amount: excessAmount.toFixed(USDC_DECIMALS),
            },
            accountContext,
          );
          if (!transferResult.success) {
            // The signer could not sign the transfer: retryable, not a defect.
            if (transferResult.error === PERPS_ERROR_CODES.KEYRING_LOCKED) {
              this.#deps.debugLogger.log(
                'HyperLiquidProvider: Auto-rebalance not signed - funds remain on HIP-3 DEX',
                { dex: dexName, excessAmount },
              );
              return false;
            }
            throw new Error(
              transferResult.error ?? PERPS_ERROR_CODES.TRANSFER_FAILED,
            );
          }

          this.#deps.debugLogger.log(
            '✅ HyperLiquidProvider: Auto-rebalance completed',
            {
              transferredBack: excessAmount.toFixed(2),
              from: dexName,
              to: transferInfo.sourceDex,
            },
          );
          return true;
        } catch (rebalanceError) {
          // Don't fail the order if rebalance fails (order already succeeded)
          this.#deps.logger.error(
            ensureError(
              rebalanceError,
              'HyperLiquidProvider.placeOrder:autoRebalance',
            ),
            this.#getErrorContext(
              'placeOrder:autoRebalance',
              {
                dex: dexName,
                excessAmount: excessAmount.toFixed(2),
                note: 'Auto-rebalance failed - funds remain on HIP-3 DEX',
              },
              {
                operation: PERPS_ERROR_OPERATION.OrderManagement,
                action: PERPS_ERROR_ACTION.PlaceOrder,
              },
            ),
          );
          return false;
        }
      } else {
        this.#deps.debugLogger.log(
          'ℹ️ HyperLiquidProvider: No auto-rebalance needed',
          {
            spendableBalance: postOrderBalance.toFixed(2),
            desiredBuffer: desiredBuffer.toFixed(2),
            threshold: HIP3_MARGIN_CONFIG.RebalanceMinThreshold.toFixed(2),
            note: 'Excess below minimum transfer threshold',
          },
        );
        return true;
      }
    } catch (balanceCheckError) {
      // Don't fail the order if balance check fails - log for monitoring
      this.#deps.logger.error(
        ensureError(
          balanceCheckError,
          'HyperLiquidProvider.placeOrder:postOrderBalanceCheck',
        ),
        this.#getErrorContext(
          'placeOrder:postOrderBalanceCheck',
          {
            dex: dexName,
            note: 'Failed to verify post-order balance for auto-rebalance',
          },
          {
            operation: PERPS_ERROR_OPERATION.OrderManagement,
            action: PERPS_ERROR_ACTION.PlaceOrder,
          },
        ),
      );
      return false;
    }
  }

  /**
   * Handle rollback of HIP-3 transfer when order fails
   * Attempts to return funds to source DEX
   * Does not throw errors - logs them for monitoring
   *
   * @param params - The operation parameters.
   * @param params.dexName - The DEX identifier (empty string for main DEX).
   * @param params.transferInfo - The transfer information.
   * @param params.transferInfo.amount - The amount value.
   * @param params.transferInfo.sourceDex - The source DEX for the transfer.
   * @param params.accountContext - Original action context for the rollback.
   * @private
   */
  async #handleHip3OrderRollback(params: Hip3TransferContext): Promise<void> {
    const { accountContext, dexName, transferInfo } = params;

    try {
      this.#deps.debugLogger.log(
        'HyperLiquidProvider: Rolling back failed order transfer',
        {
          from: dexName,
          to: transferInfo.sourceDex || 'main',
          amount: transferInfo.amount.toFixed(USDC_DECIMALS),
          reason: 'order_failed',
        },
      );

      const rollbackResult = await this.#transferBetweenDexsForContext(
        {
          sourceDex: dexName, // From HIP-3 DEX
          destinationDex: transferInfo.sourceDex, // Back to source
          amount: transferInfo.amount.toFixed(USDC_DECIMALS),
        },
        accountContext,
      );

      if (rollbackResult.success) {
        this.#deps.debugLogger.log(
          '✅ HyperLiquidProvider: Rollback successful',
          {
            amount: transferInfo.amount.toFixed(USDC_DECIMALS),
            returnedTo: transferInfo.sourceDex || 'main',
          },
        );
      } else if (rollbackResult.error === PERPS_ERROR_CODES.KEYRING_LOCKED) {
        // The signer could not sign the transfer: retryable, not a defect.
        this.#deps.debugLogger.log(
          'HyperLiquidProvider: Rollback not signed - funds remain on HIP-3 DEX',
          { dex: dexName, amount: transferInfo.amount },
        );
      } else {
        this.#deps.logger.error(
          new Error(rollbackResult.error ?? 'Rollback transfer failed'),
          this.#getErrorContext(
            'placeOrder:rollback',
            {
              dex: dexName,
              amount: transferInfo.amount.toFixed(USDC_DECIMALS),
              note: 'Rollback failed - funds remain on HIP-3 DEX',
            },
            {
              operation: PERPS_ERROR_OPERATION.OrderManagement,
              action: PERPS_ERROR_ACTION.PlaceOrder,
            },
          ),
        );
      }
    } catch (rollbackError) {
      // Log but don't throw - original order error is more important
      this.#deps.logger.error(
        ensureError(rollbackError, 'HyperLiquidProvider.placeOrder:rollback'),
        this.#getErrorContext(
          'placeOrder:rollback:exception',
          {
            dex: dexName,
            amount: transferInfo.amount.toFixed(USDC_DECIMALS),
            note: 'Rollback threw exception - funds remain on HIP-3 DEX',
          },
          {
            operation: PERPS_ERROR_OPERATION.OrderManagement,
            action: PERPS_ERROR_ACTION.PlaceOrder,
          },
        ),
      );
    }
  }

  // ============================================================================
  // Helper Methods for placeOrder Refactoring
  // ============================================================================

  /**
   * Validates order parameters before placement using provider-level validation
   *
   * @param params - The operation parameters.
   * @throws Error if validation fails
   */
  async #validateOrderBeforePlacement(params: OrderParams): Promise<void> {
    this.#deps.debugLogger.log(
      'Provider: Validating order before placement:',
      params,
    );

    const validation = await this.validateOrder(params);
    if (!validation.isValid) {
      throw new Error(
        validation.error ?? 'Order validation failed at provider level',
      );
    }
  }

  /**
   * Gets asset info and current price from the correct DEX
   *
   * @param params - The operation parameters.
   * @returns A promise that resolves to the result.
   */
  async #getAssetInfo(params: GetAssetInfoParams): Promise<GetAssetInfoResult> {
    const { symbol, dexName } = params;

    const meta = await this.#getCachedMeta({ dexName });

    const assetInfo = meta.universe.find((asset) => asset.name === symbol);
    if (!assetInfo) {
      throw new Error(
        `Asset ${symbol} not found in ${dexName ?? 'main'} DEX universe`,
      );
    }

    const currentPrice = await this.#getOrFetchPrice({
      symbol,
      dexName: dexName ?? null,
    });

    return { assetInfo, currentPrice, meta };
  }

  /**
   * Validate an explicit mode before trading setup can sign or change leverage.
   * Mode belongs to the asset, so a new order cannot change an existing book.
   *
   * @param params - Requested order and collateral mode.
   * @param assetInfo - Venue capabilities for the requested market.
   */
  async #validateMarginMode(
    params: OrderParams,
    assetInfo: MetaResponse['universe'][number],
  ): Promise<void> {
    if (params.marginMode === undefined) {
      return;
    }
    if (!Number.isInteger(params.leverage) || (params.leverage ?? 0) < 1) {
      throw new Error(PERPS_ERROR_CODES.ORDER_LEVERAGE_INVALID);
    }
    if (params.marginMode === 'cross' && !isCrossMarginSupported(assetInfo)) {
      throw new Error(PERPS_ERROR_CODES.ORDER_MARGIN_MODE_UNSUPPORTED);
    }
    const lock = await this.#readMarginModeLock(params.symbol);
    if (lock && lock.marginMode !== params.marginMode) {
      throw new Error(
        lock.reason === 'position'
          ? PERPS_ERROR_CODES.ORDER_MARGIN_MODE_POSITION_OPEN
          : PERPS_ERROR_CODES.ORDER_MARGIN_MODE_ORDER_OPEN,
      );
    }
  }

  /**
   * Read the margin mode the venue currently binds to an asset. An open
   * position fixes it first; otherwise a resting order or active TWAP fixes
   * the mode reported by the asset's leverage data.
   *
   * Positions, orders and TWAP schedules come from the live streams when the
   * target DEX has published them for this wallet on the current connection,
   * and from the venue otherwise. The leverage of a market locked by an order
   * comes from a live `activeAssetData` stream for the market (an order
   * form's available-to-trade subscription) when one is open, and from the
   * venue otherwise.
   *
   * @param symbol - Market symbol, including its DEX route when applicable.
   * @returns The locked mode and its cause, or null when nothing locks it.
   * @throws When the target DEX positions cannot be read, or when the
   * selected account changes during the read.
   */
  async #readMarginModeLock(
    symbol: string,
  ): Promise<{ marginMode: MarginMode; reason: MarginModeLockReason } | null> {
    const { dex: dexName } = parseAssetName(symbol);
    // Each venue read resolves the selected account on its own. Pin one
    // account for the whole read so positions and orders from different
    // accounts can never be combined.
    const user = await this.#walletService.getUserAddressWithDefault();
    const assertSameAccount = async (): Promise<void> => {
      const current = await this.#walletService.getUserAddressWithDefault();
      if (current.toLowerCase() !== user.toLowerCase()) {
        throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE);
      }
    };
    // Order and TWAP streams are only trusted alongside a live position
    // stream for the same DEX and wallet.
    const streamedPositions =
      this.#subscriptionService.getCachedPositionsForDex(dexName ?? '', user);
    let positions: Position[];
    if (streamedPositions) {
      positions = streamedPositions;
    } else {
      const venuePositions = await this.#queryDexPositions(dexName);
      if (!venuePositions.answered) {
        throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE);
      }
      await assertSameAccount();
      positions = venuePositions.positions;
    }
    const position = positions.find((item) => item.symbol === symbol);
    if (position) {
      return { marginMode: position.leverage.type, reason: 'position' };
    }
    const streamedOrders = streamedPositions
      ? this.#subscriptionService.getCachedOpenOrdersForDex(dexName ?? '', user)
      : null;
    const streamedTwaps = streamedPositions
      ? this.#subscriptionService.getCachedActiveTwapOrders(user)
      : null;
    const infoClient = this.#clientService.getInfoClient();
    const [orders, hasActiveTwap] = await Promise.all([
      streamedOrders ?? this.#fetchOpenOrders({ dexName }),
      streamedTwaps
        ? streamedTwaps.some((order) => order.symbol === symbol)
        : infoClient
            .twapHistory({ user })
            .then((history) => hasActiveTwapInHistory(history, symbol)),
    ]);
    if (!streamedOrders || !streamedTwaps) {
      await assertSameAccount();
    }
    if (orders.some((order) => order.coin === symbol) || hasActiveTwap) {
      // The market's leverage setting, from a live activeAssetData stream
      // (an order form's available-to-trade) when one is open.
      const streamedLeverage =
        this.#subscriptionService.getCachedActiveAssetLeverage(symbol, user);
      if (streamedLeverage) {
        return { marginMode: streamedLeverage.type, reason: 'open_order' };
      }
      const asset = await infoClient.activeAssetData({
        user,
        coin: symbol,
      });
      await assertSameAccount();
      return { marginMode: asset.leverage.type, reason: 'open_order' };
    }
    return null;
  }

  #getLeverageWriteKey(
    accountContext: AccountSupportContext,
    symbol: string,
  ): string {
    return `${accountContext.network}|${accountContext.userAddress.toLowerCase()}|${symbol}`;
  }

  #getLeverageSettingKey(marginMode: MarginMode, leverage: number): string {
    return `${marginMode}:${leverage}`;
  }

  #getOtherSettingWriteCount(key: string, settingKey: string): number {
    const ledger = this.#leverageWriteLedgers.get(key);
    if (!ledger) {
      return 0;
    }
    return ledger.totalStarts - (ledger.startsBySetting.get(settingKey) ?? 0);
  }

  #isOrderLeverageGuardValidSync(guard: OrderLeverageGuard): boolean {
    const { symbol, leverage, marginMode, accountContext } = guard;
    const key = this.#getLeverageWriteKey(accountContext, symbol);
    const settingKey = this.#getLeverageSettingKey(marginMode, leverage);
    const inFlightWrites = this.#inFlightLeverageWrites.get(key);

    if (inFlightWrites && inFlightWrites.size > 0) {
      if (!guard.appliedLocally) {
        return false;
      }
      for (const write of inFlightWrites) {
        if (write.settingKey !== settingKey) {
          return false;
        }
      }
    }

    if (
      this.#getOtherSettingWriteCount(key, settingKey) !==
      guard.otherSettingWriteCount
    ) {
      return false;
    }

    const isCurrentNetwork =
      accountContext.network === this.#clientService.getNetwork();
    const liveLeverage = isCurrentNetwork
      ? this.#subscriptionService.getLiveActiveAssetLeverage(
          symbol,
          accountContext.userAddress,
        )
      : null;

    if (guard.appliedLocally) {
      if (liveLeverage !== null) {
        return (
          liveLeverage.type === marginMode && liveLeverage.value === leverage
        );
      }
      if (
        isCurrentNetwork &&
        this.#subscriptionService.hasPostSettlementActiveAssetLeverageConflict?.(
          symbol,
          accountContext.userAddress,
          { type: marginMode, value: leverage },
        )
      ) {
        return false;
      }
      return true;
    }

    return liveLeverage?.type === marginMode && liveLeverage.value === leverage;
  }

  /**
   * Sends a leverage update to the venue while updating the per-setting write
   * ledger and registering the write with the subscription service.
   *
   * @param params - Leverage update parameters.
   * @param params.symbol - Market symbol.
   * @param params.assetId - Exchange asset ID.
   * @param params.leverage - Requested leverage value.
   * @param params.marginMode - Requested margin mode.
   * @param params.accountContext - Captured account context.
   * @returns The conflicting-setting write count at start and whether any
   * differing-setting leverage write overlapped its execution window.
   */
  async #sendLeverageUpdate(params: {
    symbol: string;
    assetId: number;
    leverage: number;
    marginMode: MarginMode;
    accountContext: AccountSupportContext;
  }): Promise<{
    otherSettingWriteCount: number;
    hadConflictingOverlap: boolean;
  }> {
    const { symbol, assetId, leverage, marginMode, accountContext } = params;
    const key = this.#getLeverageWriteKey(accountContext, symbol);
    const settingKey = this.#getLeverageSettingKey(marginMode, leverage);
    let ledger = this.#leverageWriteLedgers.get(key);
    if (!ledger) {
      ledger = { totalStarts: 0, startsBySetting: new Map() };
      this.#leverageWriteLedgers.set(key, ledger);
    }
    ledger.totalStarts += 1;
    ledger.startsBySetting.set(
      settingKey,
      (ledger.startsBySetting.get(settingKey) ?? 0) + 1,
    );
    const otherSettingWriteCount = this.#getOtherSettingWriteCount(
      key,
      settingKey,
    );

    let resolveInFlight: (() => void) | undefined;
    const inFlightPromise = new Promise<void>((resolve) => {
      resolveInFlight = resolve;
    });
    const inFlightWrite: InFlightLeverageWrite = {
      promise: inFlightPromise,
      settingKey,
      hadConflictingOverlap: false,
    };
    let inFlightSet = this.#inFlightLeverageWrites.get(key);
    if (!inFlightSet) {
      inFlightSet = new Set();
      this.#inFlightLeverageWrites.set(key, inFlightSet);
    }
    for (const existing of inFlightSet) {
      if (existing.settingKey !== settingKey) {
        existing.hadConflictingOverlap = true;
        inFlightWrite.hadConflictingOverlap = true;
      }
    }
    inFlightSet.add(inFlightWrite);

    try {
      this.#deps.debugLogger.log('Updating leverage before order:', {
        symbol,
        assetId,
        requestedLeverage: leverage,
        leverageType: marginMode,
      });

      await this.#assertNoKnownUnsupportedAccount(
        accountContext,
        'Leverage update',
        { retryMissingSupport: true },
      );
      try {
        let transportDispatched = false;
        let refusedBeforeTransport = false;
        const exchangeClient = this.#getAccountGuardedExchangeClient(
          accountContext,
          'Leverage update dispatch',
          {
            retryMissingSupport: true,
            onBeforeTransportDispatch: () => {
              transportDispatched = true;
            },
            onPreDispatchRefusal: () => {
              refusedBeforeTransport = true;
            },
          },
        );
        const tracksTransportDispatch =
          isTransportDispatchTracked(exchangeClient);
        // Frames received before or during this write may predate it.
        const finishLeverageWrite =
          this.#subscriptionService.beginActiveAssetLeverageWrite(
            symbol,
            accountContext.userAddress,
            { type: marginMode, value: leverage },
          );
        let outcome: 'applied' | 'rejected' | 'unknown' = 'unknown';
        try {
          const leverageResult = await exchangeClient.updateLeverage({
            asset: assetId,
            isCross: marginMode === 'cross',
            leverage,
          });

          if (leverageResult.status !== 'ok') {
            outcome = 'rejected';
            throw new Error(
              `Failed to update leverage: ${JSON.stringify(leverageResult)}`,
            );
          }
          outcome = 'applied';
        } catch (error) {
          // Local failures before transport dispatch (signing errors, account
          // fence refusals) and explicit venue refusals (`ApiRequestError`)
          // leave the venue's setting unchanged. Any other failure after
          // transport dispatch (timeout, dropped transport, etc.) leaves the
          // outcome unknown because the venue may still apply the write.
          if (
            refusedBeforeTransport ||
            (tracksTransportDispatch && !transportDispatched) ||
            (error instanceof HyperliquidError &&
              error.name === 'ApiRequestError')
          ) {
            outcome = 'rejected';
          }
          throw error;
        } finally {
          finishLeverageWrite(outcome);
        }
      } catch (error) {
        this.#recordUnsupportedAccountFromError(error, accountContext);
        throw error;
      }

      this.#deps.debugLogger.log('Leverage updated successfully:', {
        symbol,
        leverage,
      });
    } finally {
      inFlightSet.delete(inFlightWrite);
      if (
        inFlightSet.size === 0 &&
        this.#inFlightLeverageWrites.get(key) === inFlightSet
      ) {
        this.#inFlightLeverageWrites.delete(key);
      }
      resolveInFlight?.();
    }

    return {
      otherSettingWriteCount,
      hadConflictingOverlap: inFlightWrite.hadConflictingOverlap,
    };
  }

  /**
   * Re-verify an order's leverage guard immediately before order dispatch.
   * If a concurrent local leverage write started or is still in flight, or the
   * live stream no longer confirms the requested setting, wait for competing
   * writes to settle before falling back to sending `updateLeverage`, keep the
   * final idle check synchronous with fallback registration, and reapply if a
   * competing write still overlapped the fallback.
   *
   * @param guard - Leverage guard captured by `#prepareAssetForTrading`, if any.
   */
  async #verifyOrderLeverageBeforeDispatch(
    guard: OrderLeverageGuard | undefined,
  ): Promise<void> {
    if (!guard) {
      return;
    }

    const { symbol, assetId, leverage, marginMode, accountContext } = guard;
    const key = this.#getLeverageWriteKey(accountContext, symbol);
    const maxFallbackAttempts = 3;
    const maxDrainRounds = 3;

    for (let attempt = 1; attempt <= maxFallbackAttempts; attempt += 1) {
      if (guard.isStillValidSync()) {
        return;
      }

      // Wait for earlier-started leverage writes on this market to settle
      // before sending the fallback so an older write cannot land after our
      // fallback acknowledgement. Keep the final idle check synchronous with
      // `#sendLeverageUpdate` registration so no competing write can slip in
      // across an async helper boundary.
      let drainRounds = 0;
      while ((this.#inFlightLeverageWrites.get(key)?.size ?? 0) > 0) {
        drainRounds += 1;
        if (drainRounds > maxDrainRounds) {
          throw new Error(
            `Failed to confirm leverage before order dispatch for ${symbol}`,
          );
        }
        const inFlight = this.#inFlightLeverageWrites.get(key);
        if (inFlight && inFlight.size > 0) {
          await Promise.allSettled([...inFlight].map((entry) => entry.promise));
        }
      }

      if (guard.isStillValidSync()) {
        return;
      }

      this.#deps.debugLogger.log(
        'Order leverage guard invalidated before order dispatch; sending updateLeverage:',
        {
          symbol,
          assetId,
          requestedLeverage: leverage,
          leverageType: marginMode,
        },
      );

      guard.appliedLocally = false;
      const { otherSettingWriteCount, hadConflictingOverlap } =
        await this.#sendLeverageUpdate({
          symbol,
          assetId,
          leverage,
          marginMode,
          accountContext,
        });
      if (hadConflictingOverlap) {
        continue;
      }

      guard.otherSettingWriteCount = otherSettingWriteCount;
      guard.appliedLocally = true;

      if (guard.isStillValidSync()) {
        return;
      }
    }

    throw new Error(
      `Failed to confirm leverage before order dispatch for ${symbol}`,
    );
  }

  /**
   * Executes an order dispatch protected by a leverage guard. If the transport
   * boundary refuses dispatch because leverage was invalidated in a concurrent
   * turn, the SDK's per-wallet execution lock has already been released so
   * this helper can safely send `updateLeverage` and retry the order with a
   * fresh nonce.
   *
   * @param guard - Leverage guard captured by `#prepareAssetForTrading`, if any.
   * @param execute - Order dispatch invocation using the guarded exchange client.
   * @returns The order dispatch result.
   */
  async #executeWithOrderLeverageRetry<Result>(
    guard: OrderLeverageGuard | undefined,
    execute: () => Promise<Result>,
  ): Promise<Result> {
    if (!guard) {
      return await execute();
    }

    const maxDispatchAttempts = 4;
    let remainingAttempts = maxDispatchAttempts;

    // Fast path: if the guard is already valid (matching live stream or clean
    // non-overlapping preparation write), dispatch without waiting on any
    // fallback turn.
    if (guard.isStillValidSync()) {
      remainingAttempts -= 1;
      try {
        return await execute();
      } catch (error) {
        if (!(error instanceof OrderLeverageInvalidatedError)) {
          throw error;
        }
      }
    }

    // Serialize fallback leverage re-application and order dispatch per
    // `(network, wallet, symbol)` so concurrent orders with different leverages
    // take turns cleanly instead of invalidating each other during signing.
    const key = this.#getLeverageWriteKey(guard.accountContext, guard.symbol);
    const previous = this.#leverageFallbackChains.get(key) ?? Promise.resolve();
    let releaseCurrent: (() => void) | undefined;
    const current = new Promise<void>((resolve) => {
      releaseCurrent = resolve;
    });
    const tail = previous.then(() => current);
    this.#leverageFallbackChains.set(key, tail);

    await previous;
    try {
      for (let attempt = 1; attempt <= remainingAttempts; attempt += 1) {
        await this.#verifyOrderLeverageBeforeDispatch(guard);
        try {
          return await execute();
        } catch (error) {
          if (!(error instanceof OrderLeverageInvalidatedError)) {
            throw error;
          }
          if (attempt === remainingAttempts) {
            throw new Error(
              `Failed to confirm leverage before order dispatch for ${guard.symbol}`,
            );
          }
        }
      }

      throw new Error(
        `Failed to confirm leverage before order dispatch for ${guard.symbol}`,
      );
    } finally {
      releaseCurrent?.();
      if (this.#leverageFallbackChains.get(key) === tail) {
        this.#leverageFallbackChains.delete(key);
      }
    }
  }

  /**
   * Prepares asset for trading by updating leverage if specified
   *
   * @param params - The operation parameters.
   * @returns A leverage guard to re-verify before dispatch whenever leverage
   * was requested (whether skipped or applied immediately), or `undefined`
   * when no leverage was requested.
   */
  async #prepareAssetForTrading(
    params: PrepareAssetForTradingParams,
  ): Promise<OrderLeverageGuard | undefined> {
    const { symbol, assetId, leverage, accountContext } = params;

    if (!leverage) {
      return undefined;
    }

    const marginMode =
      params.marginMode ?? (await this.#resolveDefaultMarginMode(symbol));
    const key = this.#getLeverageWriteKey(accountContext, symbol);
    const settingKey = this.#getLeverageSettingKey(marginMode, leverage);
    const otherSettingWriteCount = this.#getOtherSettingWriteCount(
      key,
      settingKey,
    );

    // Skip the write only when a live activeAssetData stream for this account,
    // market and network already reports the requested setting and no leverage
    // write is currently in flight. Without one, the venue's setting is
    // unknown, so it is always sent.
    const liveLeverage =
      accountContext.network === this.#clientService.getNetwork()
        ? this.#subscriptionService.getLiveActiveAssetLeverage(
            symbol,
            accountContext.userAddress,
          )
        : null;
    if (
      (this.#inFlightLeverageWrites.get(key)?.size ?? 0) === 0 &&
      liveLeverage?.type === marginMode &&
      liveLeverage.value === leverage
    ) {
      const guard: OrderLeverageGuard = {
        symbol,
        assetId,
        leverage,
        marginMode,
        accountContext,
        otherSettingWriteCount,
        appliedLocally: false,
        isStillValidSync: () => this.#isOrderLeverageGuardValidSync(guard),
      };
      return guard;
    }

    const {
      otherSettingWriteCount: appliedOtherSettingWriteCount,
      hadConflictingOverlap,
    } = await this.#sendLeverageUpdate({
      symbol,
      assetId,
      leverage,
      marginMode,
      accountContext,
    });
    const guard: OrderLeverageGuard = {
      symbol,
      assetId,
      leverage,
      marginMode,
      accountContext,
      otherSettingWriteCount: appliedOtherSettingWriteCount,
      appliedLocally: !hadConflictingOverlap,
      isStillValidSync: () => this.#isOrderLeverageGuardValidSync(guard),
    };
    return guard;
  }

  /**
   * Resolve the margin mode for an order that omits one. HyperLiquid refuses
   * to switch mode while a position is open, so an open position's mode wins
   * over the isolated default (e.g. flipping a Cross position).
   *
   * @param symbol - Market symbol, including its DEX route when applicable.
   * @returns The open position's mode, or isolated when there is none or it
   * cannot be read.
   */
  async #resolveDefaultMarginMode(symbol: string): Promise<MarginMode> {
    const { dex: dexName } = parseAssetName(symbol);
    try {
      const positions = await this.#getPositionsForOperation(dexName ?? '');
      return (
        positions.find((position) => position.symbol === symbol)?.leverage
          .type ?? 'isolated'
      );
    } catch (error) {
      this.#deps.debugLogger.log(
        'Open position margin mode unavailable: defaulting to isolated',
        {
          symbol,
          error: ensureError(
            error,
            'HyperLiquidProvider.resolveDefaultMarginMode',
          ).message,
        },
      );
      return 'isolated';
    }
  }

  /**
   * Handles HIP-3 pre-order balance management
   *
   * @param params - The operation parameters.
   * @returns A promise that resolves to the result.
   */
  async #handleHip3PreOrder(
    params: HandleHip3PreOrderParams,
  ): Promise<HandleHip3PreOrderResult> {
    const {
      accountContext,
      dexName,
      symbol,
      orderPrice,
      positionSize,
      leverage,
      isBuy,
    } = params;

    // TAT-3304: Only USDC-collateral HIP-3 DEXs are supported for trading.
    // Following the USDH sunset, reject orders on any non-USDC-collateral
    // DEX here instead of attempting the (now-removed) USDH auto-swap path.
    // Market discovery (#fetchMarketsForDex) already filters such DEXs out,
    // so this is a defense-in-depth check against stale caches or a
    // misconfigured allowlist entry.
    const isUsdcDex = await this.#isUsdcCollateralDex(dexName);
    if (!isUsdcDex) {
      this.#deps.debugLogger.log(
        'HyperLiquidProvider: Rejecting order for non-USDC-collateral DEX',
        {
          dexName,
          symbol,
        },
      );

      throw new Error(PERPS_ERROR_CODES.UNSUPPORTED_COLLATERAL);
    }

    if (this.#useUnifiedAccount) {
      this.#deps.debugLogger.log('Using Unified Account (no manual transfer)', {
        symbol,
        dex: dexName,
      });
      return { transferInfo: null };
    }

    this.#deps.debugLogger.log('Using manual auto-transfer', {
      symbol,
      dex: dexName,
    });

    const requiredMarginWithBuffer = await this.#calculateHip3RequiredMargin({
      symbol,
      dexName,
      positionSize,
      orderPrice,
      leverage,
      isBuy,
    });

    try {
      const transferInfo = await this.#autoTransferForHip3Order({
        targetDex: dexName,
        requiredMargin: requiredMarginWithBuffer,
        accountContext,
      });
      return { transferInfo };
    } catch (transferError) {
      const errorMsg = (transferError as Error)?.message || '';

      if (errorMsg.includes('Cannot transfer with DEX abstraction enabled')) {
        this.#deps.debugLogger.log(
          'Detected DEX abstraction is enabled, switching mode',
        );
        this.#useUnifiedAccount = true;
        return { transferInfo: null };
      }

      throw transferError;
    }
  }

  /**
   * Submits order with atomic rollback for HIP-3 failures
   *
   * @param params - The operation parameters.
   * @returns A promise that resolves to the result.
   */
  async #submitOrderWithRollback(
    params: SubmitOrderWithRollbackParams,
  ): Promise<OrderResult> {
    const { orders, grouping, isHip3Order, dexName, transferInfo, symbol } =
      params;

    const exchangeClient = this.#getAccountGuardedExchangeClient(
      params.accountContext,
      'Order submission dispatch',
      { leverageGuard: params.leverageGuard },
    );

    const builder = params.chargesMetamaskBuilderFee
      ? await this.#getBuilderOrderContext(
          params.builderFeeSetupContext ??
            (await this.#ensureBuilderFeeSetup(
              undefined,
              {},
              params.accountContext,
            )),
        )
      : undefined;

    this.#deps.debugLogger.log('Submitting order via asset ID routing', {
      symbol,
      assetId: orders[0].a,
      orderCount: orders.length,
      mainOrder: orders[0],
      dexName: dexName ?? 'main',
      isHip3: Boolean(dexName),
    });

    try {
      await this.#assertNoKnownUnsupportedAccount(
        params.accountContext,
        'Order submission',
      );
      const submittedOrders = this.#applySubscriptionCloid(orders);
      const mainOrder = submittedOrders[0];
      let ackContext: RestingOrderAckContext | undefined;
      const result = await this.#executeWithOrderLeverageRetry(
        params.leverageGuard,
        async () => {
          // Capture the active user-data stream binding and connection epoch
          // immediately before each exchange round-trip so a deferred ACK that
          // settles after a reconnect or stream reset is not written into the
          // new stream's caches.
          ackContext = undefined;
          if (mainOrder && 'limit' in mainOrder.t) {
            try {
              ackContext =
                this.#subscriptionService.captureOrderAckContext(symbol);
            } catch (captureError) {
              this.#deps.logger.error(
                ensureError(
                  captureError,
                  'HyperLiquidProvider.submitOrderWithRollback',
                ),
                this.#getErrorContext('captureOrderAckContext', { symbol }),
              );
            }
          }
          return await exchangeClient.order({
            orders: submittedOrders,
            grouping,
            ...(builder && { builder }),
          });
        },
      );

      if (result.status !== 'ok') {
        throw new Error(`Order failed: ${JSON.stringify(result)}`);
      }

      const status = result.response?.data?.statuses?.[0];
      if (hasProperty(status, 'error') && typeof status.error === 'string') {
        throw createStatusError(status.error, result);
      }
      // Note: `in` narrows the HyperLiquid SDK discriminated union to the
      // branch that has the property; `hasProperty` types the property as
      // `unknown`, losing downstream access to `.oid`, `.totalSz`, `.avgPx`.
      /* eslint-disable no-restricted-syntax */
      const restingOrder =
        isStatusObject(status) && 'resting' in status ? status.resting : null;
      const filledOrder =
        isStatusObject(status) && 'filled' in status ? status.filled : null;
      /* eslint-enable no-restricted-syntax */

      // Show the resting order now instead of after the next throttled
      // openOrders snapshot. Only a plain limit order: a trigger order's row
      // needs trigger details the snapshot supplies. The order is already
      // accepted, so a failure here must not report it as failed.
      if (restingOrder && mainOrder && 'limit' in mainOrder.t && ackContext) {
        const size = String(mainOrder.s);
        try {
          this.#subscriptionService.reconcileRestingOrderAck(
            params.accountContext.userAddress,
            {
              coin: symbol,
              side: mainOrder.b ? 'B' : 'A',
              limitPx: String(mainOrder.p),
              sz: size,
              oid: restingOrder.oid,
              timestamp: Date.now(),
              origSz: size,
              triggerCondition: 'N/A',
              isTrigger: false,
              // HyperLiquid uses '' for an absent trigger price; adaptOrderFromSDK
              // treats any non-empty string (including '0') as Order.triggerPrice.
              triggerPx: '',
              children: [],
              isPositionTpsl: false,
              reduceOnly: mainOrder.r ?? false,
              orderType: DETAILED_ORDER_TYPES.LIMIT,
              tif: mainOrder.t.limit.tif,
              cloid: restingOrder.cloid ?? null,
            },
            ackContext,
          );
        } catch (reconcileError) {
          this.#deps.logger.error(
            ensureError(
              reconcileError,
              'HyperLiquidProvider.submitOrderWithRollback',
            ),
            this.#getErrorContext('reconcileRestingOrderAck', { symbol }),
          );
        }
      }

      // Success - auto-rebalance excess funds
      if (isHip3Order && transferInfo && dexName) {
        await this.#handleHip3PostOrderRebalance({
          accountContext: params.accountContext,
          dexName,
          transferInfo,
        });
      }

      return {
        success: true,
        orderId: restingOrder?.oid?.toString() ?? filledOrder?.oid?.toString(),
        filledSize: filledOrder?.totalSz,
        // The main order's `s` is the final normalized size sent to the exchange
        // (post precision rounding and USD recalculation). TradingService uses
        // it to classify partial fills. The SDK types `s` as `string | number`,
        // so normalize to the string OrderResult shape while preserving
        // `undefined` when no order was built.
        submittedSize:
          orders[0]?.s === undefined ? undefined : String(orders[0].s),
        averagePrice: filledOrder?.avgPx,
      };
    } catch (orderError) {
      this.#recordUnsupportedAccountFromError(
        orderError,
        params.accountContext,
      );
      // Failure - rollback transfer
      if (transferInfo && dexName) {
        await this.#handleHip3OrderRollback({
          accountContext: params.accountContext,
          dexName,
          transferInfo,
        });
      }
      throw orderError;
    }
  }

  /**
   * Handles order errors with proper error mapping
   *
   * @param params - The operation parameters.
   * @returns The result of the operation.
   */
  async #handleOrderError(
    params: HandleOrderErrorParams,
  ): Promise<OrderResult> {
    const { error, symbol, orderType, isBuy, reportFailure } = params;
    const signerFailure = await this.#handleSignerFailure(error, 'placeOrder', {
      symbol,
      orderType,
      isBuy,
    });
    if (signerFailure) {
      return createErrorResult(signerFailure, { success: false });
    }
    const mappedError = this.#mapError(error);
    const isExpectedAccountState = isHyperLiquidUserNotFoundError(error);

    // A wallet with no Hyperliquid account is an expected pre-account state,
    // not an app defect — same policy already applied to every other
    // user-scoped exchange write in this provider. Keep it out of Sentry; the
    // failure is still reported to the caller (and to trade analytics) via the
    // mapped EXCHANGE_ACCOUNT_NOT_FOUND code below.
    if (isExpectedAccountState) {
      this.#deps.debugLogger.log(
        '[handleOrderError] Wallet has no Hyperliquid account, order cannot be placed',
        { symbol, orderType, isBuy },
      );
    } else if (reportFailure) {
      this.#deps.logger.error(
        mappedError,
        await this.#getTradingErrorContext(
          'placeOrder',
          mappedError,
          {
            symbol,
            orderType,
            isBuy,
          },
          {
            operation: PERPS_ERROR_OPERATION.OrderManagement,
            action: PERPS_ERROR_ACTION.PlaceOrder,
          },
        ),
      );
    }

    return createErrorResult(mappedError, { success: false });
  }

  /**
   * Place an order using direct wallet signing
   *
   * Refactored to use helper methods for better maintainability and reduced complexity.
   * Each helper method is focused on a single responsibility.
   *
   * @param input - Order parameters
   * @param _retryCount - Unused. Kept so `reportFailure` stays the third argument.
   * @param reportFailure - Whether this call owns provider-level error reporting.
   * @returns A promise that resolves to the result.
   */
  async placeOrder(
    input: OrderParams,
    _retryCount = 0,
    reportFailure = true,
  ): Promise<OrderResult> {
    return await this.#placeOrder(input, _retryCount, reportFailure);
  }

  /**
   * Place an order while preserving one account context across parent actions
   * and minimum-value retries.
   *
   * @param input - Order parameters.
   * @param _retryCount - Unused. Preserves the public call shape internally.
   * @param reportFailure - Whether this call owns provider-level reporting.
   * @param expectedAccountContext - Context captured by a parent action or the
   * first minimum-value attempt.
   * @returns The order result.
   */
  async #placeOrder(
    input: OrderParams,
    _retryCount: number,
    reportFailure: boolean,
    expectedAccountContext?: AccountSupportContext,
  ): Promise<OrderResult> {
    const deferProviderErrorReport = input.deferProviderErrorReport === true;
    const params = { ...input };
    delete params.deferProviderErrorReport;
    const shouldReportFailure = reportFailure && !deferProviderErrorReport;
    if (params.expectedScaleLadder !== undefined) {
      return {
        success: false,
        error: PERPS_ERROR_CODES.ORDER_SCALE_PREVIEW_STALE,
      };
    }
    let actionAccountContext = expectedAccountContext;
    try {
      this.#deps.debugLogger.log('Placing order via HyperLiquid SDK:', params);

      // Basic sync validation (backward compatibility)
      const validation = validateOrderParams({
        coin: params.symbol,
        size: params.size,
        price: params.price,
        orderType: params.orderType,
        triggerPrice: params.triggerPrice,
        takeProfitPrice: params.takeProfitPrice,
        stopLossPrice: params.stopLossPrice,
        takeProfitSize: params.takeProfitSize,
        stopLossSize: params.stopLossSize,
        tpslLinkage: params.tpslLinkage,
        grouping: params.grouping,
        timeInForce: params.timeInForce,
        clientOrderId: params.clientOrderId,
        ...pickStrategyParams(params),
      });
      if (!validation.isValid) {
        throw new Error(validation.error);
      }

      // Strategy placements expand into an execution schedule rather than a
      // single order, so they leave the shared path here — before the order
      // array, the HIP-3 transfer, and the atomic single-order submit, none of
      // which describe what a TWAP, a ladder, or a chase does.
      if (isStrategyOrderType(params.orderType)) {
        return await this.#placeStrategyOrder(
          params,
          params.orderType,
          expectedAccountContext,
        );
      }

      // Extract DEX name for API calls (main DEX = null)
      const { dex: dexName } = parseAssetName(params.symbol);

      // 1. Get asset info and current price before validation so price-less
      // callers (e.g. flipPosition) can validate against the live fetched price.
      const { assetInfo, currentPrice, meta } = await this.#getAssetInfo({
        symbol: params.symbol,
        dexName,
      });

      // A price or partial size that rounds away at the asset precision is
      // caught here, as soon as szDecimals is known and before anything is
      // committed: the signing prompts in #ensureReadyForTrading, the leverage
      // change in #prepareAssetForTrading, and the HIP-3 margin transfer all
      // come later.
      const precision = validateOrderPrecision({
        triggerPrice: params.triggerPrice,
        takeProfitPrice: params.takeProfitPrice,
        stopLossPrice: params.stopLossPrice,
        takeProfitSize: params.takeProfitSize,
        stopLossSize: params.stopLossSize,
        szDecimals: assetInfo.szDecimals,
      });
      if (!precision.isValid) {
        throw new Error(precision.error);
      }

      // Allow override with UI-provided price (optimization to avoid API call).
      const effectivePrice =
        params.currentPrice && params.currentPrice > 0
          ? params.currentPrice
          : currentPrice;

      if (params.currentPrice && params.currentPrice > 0) {
        this.#deps.debugLogger.log('Using provided current price:', {
          coin: params.symbol,
          providedPrice: effectivePrice,
          source: 'UI price feed',
        });
      }

      // Validate order at provider level (enforces USD validation rules).
      // Pass effectivePrice so price-less market orders (e.g. flipPosition)
      // validate against the live fetched price instead of failing with
      // ORDER_PRICE_REQUIRED.
      await this.#validateOrderBeforePlacement({
        ...params,
        currentPrice: effectivePrice,
      });

      // Ensure provider is ready for trading (includes signing operations).
      // Kept after validation so invalid orders never trigger signature prompts
      // (builder-fee approval, DEX abstraction enablement, etc.).
      const { chargesMetamaskBuilderFee } = this.#resolveOrderFeePolicy(params);
      const { accountContext, builderFeeSetupContext } =
        await this.#ensureReadyForTrading({
          requiresBuilderFee: chargesMetamaskBuilderFee,
          accountContext: actionAccountContext,
        });
      actionAccountContext = accountContext;

      // Debug: Log asset map state before order placement
      const allMapKeys = Array.from(this.#symbolToAssetId.keys());
      const hip3Keys = allMapKeys.filter((key) => key.includes(':'));
      const assetExists = this.#symbolToAssetId.has(params.symbol);
      this.#deps.debugLogger.log('Asset map state at order time', {
        requestedCoin: params.symbol,
        assetExistsInMap: assetExists,
        totalAssetsInMap: this.#symbolToAssetId.size,
        hip3AssetsCount: hip3Keys.length,
        hip3AssetsSample: hip3Keys.slice(0, 10),
        hip3Enabled: this.#hip3Enabled,
        allowlistMarkets: this.#allowlistMarkets,
        blocklistMarkets: this.#blocklistMarkets,
      });

      // Normalize the deprecated decimal `slippage` to bps once so both the
      // price-staleness check and the limit-price calc see the same value.
      const normalizedMaxSlippageBps =
        params.maxSlippageBps ??
        (typeof params.slippage === 'number'
          ? Math.round(params.slippage * BASIS_POINTS_DIVISOR)
          : undefined);

      const { finalPositionSize } = calculateFinalPositionSize({
        usdAmount: params.usdAmount,
        size: params.size,
        currentPrice: effectivePrice,
        priceAtCalculation: params.priceAtCalculation,
        maxSlippageBps: normalizedMaxSlippageBps,
        szDecimals: assetInfo.szDecimals,
        leverage: params.leverage,
        reduceOnly: params.reduceOnly,
      });

      const { orderPrice, formattedSize, formattedPrice } =
        calculateOrderPriceAndSize({
          orderType: params.orderType,
          isBuy: params.isBuy,
          finalPositionSize,
          currentPrice: effectivePrice,
          limitPrice: params.price,
          triggerPrice: params.triggerPrice,
          maxSlippageBps: normalizedMaxSlippageBps,
          szDecimals: assetInfo.szDecimals,
        });

      // 4. Get asset ID and validate it exists
      const assetId = await this.#getAssetIdWithRepair({
        symbol: params.symbol,
        dexName,
        meta,
      });

      this.#deps.debugLogger.log('Resolved DEX-specific asset ID', {
        coin: params.symbol,
        dex: dexName ?? 'main',
        assetId,
      });

      // 5. Update leverage if specified
      const leverageGuard = await this.#prepareAssetForTrading({
        symbol: params.symbol,
        assetId,
        leverage: params.leverage,
        marginMode: params.marginMode,
        accountContext,
      });

      // 6. Handle HIP-3 balance management (if applicable)
      const isHip3Order = dexName !== null;
      let transferInfo: Hip3TransferInfo | null = null;

      if (isHip3Order && dexName) {
        const effectiveLeverage = params.leverage ?? assetInfo.maxLeverage ?? 1;
        const hip3Result = await this.#handleHip3PreOrder({
          accountContext,
          dexName,
          symbol: params.symbol,
          orderPrice,
          positionSize: parseFloat(formattedSize),
          leverage: effectiveLeverage,
          isBuy: params.isBuy,
          maxLeverage: assetInfo.maxLeverage,
        });
        transferInfo = hip3Result.transferInfo;
      }

      // 7. Build orders array (main + TP/SL if specified)
      const { orders, grouping } = buildOrdersArray({
        assetId,
        isBuy: params.isBuy,
        formattedPrice,
        formattedSize,
        reduceOnly: params.reduceOnly ?? false,
        orderType: params.orderType,
        timeInForce: params.timeInForce,
        clientOrderId: params.clientOrderId,
        triggerPrice: params.triggerPrice,
        takeProfitPrice: params.takeProfitPrice,
        stopLossPrice: params.stopLossPrice,
        takeProfitSize: params.takeProfitSize,
        stopLossSize: params.stopLossSize,
        szDecimals: assetInfo.szDecimals,
        // The provider-agnostic linkage wins; `grouping` is the deprecated
        // HyperLiquid-shaped spelling kept for existing callers.
        grouping: params.tpslLinkage
          ? adaptTpslLinkageToGrouping(params.tpslLinkage)
          : params.grouping,
      });

      // 8. Submit order with atomic rollback
      return await this.#submitOrderWithRollback({
        orders,
        grouping,
        isHip3Order,
        dexName,
        transferInfo,
        symbol: params.symbol,
        assetId,
        chargesMetamaskBuilderFee,
        accountContext,
        builderFeeSetupContext,
        leverageGuard,
      });
    } catch (error) {
      // The venue can reject an order the minimum check above accepted, when
      // its price differs from the one the order was sized at. Growing the
      // order to clear the minimum would submit more than the user approved,
      // so an opening order fails with the typed code instead and the client
      // re-quotes. Reduce-only and strategy orders keep the venue's error: a
      // close is capped at the position, and the minimum applies to each TWAP
      // slice or ladder rung rather than the total.
      const errorMessage = ensureError(
        error,
        'HyperLiquidProvider.placeOrder',
      ).message;
      const isMinimumOrderError =
        errorMessage.includes('Order must have minimum value of $10') ||
        errorMessage.includes('Order 0: Order must have minimum value');

      return await this.#handleOrderError({
        error:
          isMinimumOrderError &&
          !params.reduceOnly &&
          !isStrategyOrderType(params.orderType)
            ? new PerpsControllerError(
                PERPS_ERROR_CODES.ORDER_SIZE_MIN,
                PERPS_ERROR_CODES.ORDER_SIZE_MIN,
                undefined,
                { cause: error },
              )
            : error,
        symbol: params.symbol,
        orderType: params.orderType,
        isBuy: params.isBuy,
        reportFailure: shouldReportFailure,
      });
    }
  }

  /**
   * Dispatch a strategy placement to the handler that owns it.
   *
   * @param params - Order parameters, already validated.
   * @param orderType - The strategy type, narrowed by the caller.
   * @param expectedAccountContext - Context captured by a parent action.
   * @returns A promise that resolves to the result.
   */
  async #placeStrategyOrder(
    params: OrderParams,
    orderType: StrategyOrderType,
    expectedAccountContext?: AccountSupportContext,
  ): Promise<OrderResult> {
    // Captured before the shared preamble, not after it: that preamble awaits
    // asset info, validation, trading readiness and a leverage update, and a
    // disconnect during any of them has to be seen before or after submission.
    const generation = this.#strategyGeneration;

    if (orderType !== 'chase') {
      const context = await this.#prepareStrategyPlacement(
        params,
        expectedAccountContext,
      );
      return await this.#submitPreparedStrategy(params, context, async () => {
        if (generation !== this.#strategyGeneration) {
          throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
        }
        return orderType === 'twap'
          ? await this.#placeTwapOrder(params, context, generation)
          : await this.#placeScaleOrder(params, context, generation);
      });
    }

    // The venue caps chases per account and network, the same scope
    // `getChaseOrders` lists, so sessions retained for another account or
    // network do not take this one's slots. The placement is bound to the
    // context it was counted against.
    const accountContext: AccountSupportContext = expectedAccountContext ?? {
      lifecycleGeneration: this.#lifecycleGeneration,
      network: this.#clientService.isTestnetMode() ? 'testnet' : 'mainnet',
      userAddress: await this.#walletService.getUserAddressWithDefault(),
    };
    const scope = getChaseScope(accountContext);
    if (this.#chasePlacementBlockers > 0) {
      throw new Error(PERPS_ERROR_CODES.ORDER_CHASE_ABANDONED);
    }
    // The chase slot is claimed before the preamble, not after it: the preamble
    // completes the signing setup and can change the asset's leverage, and a
    // request that is going to be refused for exceeding the venue's cap must
    // not cost either. Reserved in the same synchronous step it is checked, so
    // concurrent placements cannot both see room during the round trips that
    // follow.
    const activeChases = [...this.#chaseSessions.values()].filter(
      (session) =>
        session.active && getChaseScope(session.accountContext) === scope,
    ).length;
    const scopeInFlight = this.#chasePlacementsInFlightByScope.get(scope) ?? 0;
    if (activeChases + scopeInFlight >= CHASE_ORDER_CONFIG.MaxActiveSessions) {
      throw new Error(PERPS_ERROR_CODES.ORDER_CHASE_LIMIT_REACHED);
    }
    this.#chasePlacementsInFlight += 1;
    this.#chasePlacementsInFlightByScope.set(scope, scopeInFlight + 1);
    this.#pauseChaseTicksForPlacement();

    let settlePlacement: (() => void) | undefined;
    const placementWaiter = new Promise<void>((resolve) => {
      settlePlacement = resolve;
    });
    this.#chasePlacementWaiters.add(placementWaiter);

    try {
      await this.#chaseTickQueue;
      const context = await this.#prepareStrategyPlacement(
        params,
        accountContext,
      );
      return await this.#submitPreparedStrategy(
        params,
        context,
        async () => await this.#startChaseSession(params, context, generation),
      );
    } finally {
      settlePlacement?.();
      this.#chasePlacementWaiters.delete(placementWaiter);
      this.#chasePlacementsInFlight -= 1;
      const remainingInScope =
        (this.#chasePlacementsInFlightByScope.get(scope) ?? 0) - 1;
      if (remainingInScope > 0) {
        this.#chasePlacementsInFlightByScope.set(scope, remainingInScope);
      } else {
        this.#chasePlacementsInFlightByScope.delete(scope);
      }
      if (this.#chasePlacementsInFlight === 0) {
        this.#resumeChaseTicksAfterPlacement();
      }
    }
  }

  /**
   * Submit a prepared strategy and settle any manual HIP-3 collateral move.
   *
   * Scale and Chase leave regular orders or fills on the venue, so the normal
   * HIP-3 post-order balance check can return any unreserved excess. Native
   * TWAP executes future slices, so its transferred collateral stays on the
   * routed DEX until cancellation confirms the schedule has stopped.
   *
   * @param params - Strategy order parameters.
   * @param context - Prepared placement and HIP-3 transfer context.
   * @param submit - Venue submission.
   * @returns The strategy placement result.
   */
  async #submitPreparedStrategy(
    params: OrderParams,
    context: StrategyPlacementContext,
    submit: () => Promise<OrderResult>,
  ): Promise<OrderResult> {
    const { accountContext, dexName, network, transferInfo, userAddress } =
      context;
    let result: OrderResult;

    try {
      result = await submit();
    } catch (error) {
      this.#recordUnsupportedAccountFromError(error, accountContext);
      if (dexName && transferInfo) {
        await this.#handleHip3OrderRollback({
          accountContext,
          dexName,
          transferInfo,
        });
      }
      throw error;
    }
    if (!result.success && result.error) {
      this.#recordUnsupportedAccountFromError(
        new Error(result.error),
        accountContext,
      );
    }

    const resultFilledSize = new BigNumber(result.filledSize ?? 0);
    const hasVenueExposure =
      result.success === true ||
      result.orderId !== undefined ||
      (result.childOrderIds?.length ?? 0) > 0 ||
      (resultFilledSize.isFinite() && resultFilledSize.gt(0));
    if (dexName && transferInfo && !hasVenueExposure) {
      await this.#handleHip3OrderRollback({
        accountContext,
        dexName,
        transferInfo,
      });
      return result;
    }

    if (params.orderType === 'twap' && result.orderId) {
      this.#trackedTwapOrders.set(
        getTwapOrderScopeKey({
          network,
          userAddress,
          orderId: result.orderId,
        }),
        {
          symbol: params.symbol,
          ...(dexName && transferInfo
            ? {
                hip3Transfer: {
                  accountContext,
                  dexName,
                  transferInfo,
                },
              }
            : {}),
        },
      );
      return result;
    }

    if (
      params.orderType === 'chase' &&
      result.success &&
      result.orderId &&
      dexName &&
      transferInfo
    ) {
      const session = this.#chaseSessions.get(result.orderId);
      if (session) {
        session.hip3Transfer = {
          accountContext,
          dexName,
          transferInfo,
        };
        return result;
      }
    }

    if (params.orderType === 'chase' && hasVenueExposure) {
      // A stale placement can fail after its child rests and the best-effort
      // retraction is refused. With no session left to own that child, keep
      // manual HIP-3 collateral on its DEX until the caller cancels the
      // reported exchange ID.
      return result;
    }

    if (dexName && transferInfo) {
      await this.#handleHip3PostOrderRebalance({
        accountContext,
        dexName,
        transferInfo,
      });
    }

    return result;
  }

  /**
   * Run the shared preamble every strategy placement needs.
   *
   * Mirrors the single-order path's own preamble — validate against a live
   * price, complete the signing setup, resolve the asset ID, apply leverage —
   * so a strategy order is held to the same rules as an ordinary one.
   *
   * @param params - Order parameters.
   * @param expectedAccountContext - Context captured by a parent action.
   * @returns The asset and sizing context the strategy handlers submit with.
   */
  async #prepareStrategyPlacement(
    params: OrderParams,
    expectedAccountContext?: AccountSupportContext,
  ): Promise<StrategyPlacementContext> {
    const { dex: dexName } = parseAssetName(params.symbol);

    const { assetInfo, currentPrice, meta } = await this.#getAssetInfo({
      symbol: params.symbol,
      dexName,
    });

    const effectivePrice =
      params.currentPrice && params.currentPrice > 0
        ? params.currentPrice
        : currentPrice;

    await this.#validateOrderBeforePlacement({
      ...params,
      currentPrice: effectivePrice,
    });

    const normalizedMaxSlippageBps =
      params.maxSlippageBps ??
      (typeof params.slippage === 'number'
        ? Math.round(params.slippage * BASIS_POINTS_DIVISOR)
        : undefined);

    const { finalPositionSize } = calculateFinalPositionSize({
      usdAmount: params.usdAmount,
      size: params.size,
      currentPrice: effectivePrice,
      priceAtCalculation: params.priceAtCalculation,
      maxSlippageBps: normalizedMaxSlippageBps,
      szDecimals: assetInfo.szDecimals,
      leverage: params.leverage,
      reduceOnly: params.reduceOnly,
    });

    const formattedSize = formatHyperLiquidSize({
      size: finalPositionSize,
      szDecimals: assetInfo.szDecimals,
    });

    // Everything below is checked here, before anything is signed: it needs
    // `szDecimals`, which only arrives with the asset info above, and these are
    // caller mistakes that must not cost a leverage change or a signing prompt
    // first.
    const ladder =
      params.orderType === 'scale'
        ? this.#buildScaleLadder({
            params,
            szDecimals: assetInfo.szDecimals,
            finalPositionSize,
          })
        : undefined;

    // `validateOrder` applied the venue minimum to the notional the caller
    // asked for; this applies it to the size actually being submitted. The two
    // differ whenever sizing floors onto the grid rather than rounding up to
    // meet the requested USD — which is exactly what a reduce-only order does,
    // since the venue rejects a close larger than the position. A boundary
    // amount can therefore clear the check the caller sees and still arrive
    // under the minimum the venue charges against what it receives.
    if (params.orderType === 'twap' || params.orderType === 'chase') {
      const submittedNotional = parseFloat(formattedSize) * effectivePrice;
      const minimumNotional =
        params.orderType === 'twap'
          ? HYPERLIQUID_TWAP_LIMITS.MinNotionalUsd
          : this.#getMinimumOrderSize();

      if (submittedNotional < minimumNotional) {
        throw new Error(
          params.orderType === 'twap'
            ? PERPS_ERROR_CODES.ORDER_TWAP_NOTIONAL_TOO_SMALL
            : PERPS_ERROR_CODES.ORDER_SIZE_MIN,
        );
      }
    }

    // Kept after validation so an invalid strategy order never triggers the
    // signature prompts in trading setup — same ordering as `placeOrder`.
    const { chargesMetamaskBuilderFee } = this.#resolveOrderFeePolicy(params);
    const tradingActionContext = chargesMetamaskBuilderFee
      ? await this.#ensureReadyForTrading({
          requiresBuilderFee: true,
          accountContext: expectedAccountContext,
        })
      : await this.#ensureReadyForTrading({
          requiresBuilderFee: false,
          accountContext: expectedAccountContext,
        });
    const { accountContext, builderFeeSetupContext } = tradingActionContext;

    const assetId = await this.#getAssetIdWithRepair({
      symbol: params.symbol,
      dexName,
      meta,
    });

    const leverageGuard = await this.#prepareAssetForTrading({
      symbol: params.symbol,
      assetId,
      leverage: params.leverage,
      marginMode: params.marginMode,
      accountContext,
    });

    const builder = builderFeeSetupContext
      ? await this.#getBuilderOrderContext(builderFeeSetupContext)
      : undefined;
    const { network, userAddress } = accountContext;

    let transferInfo: Hip3TransferInfo | null = null;
    if (dexName) {
      const orderPrice =
        ladder === undefined
          ? effectivePrice
          : Math.max(...ladder.prices.map(Number.parseFloat));
      const hip3Result = await this.#handleHip3PreOrder({
        accountContext,
        dexName,
        symbol: params.symbol,
        orderPrice,
        positionSize: parseFloat(formattedSize),
        leverage: params.leverage ?? assetInfo.maxLeverage ?? 1,
        isBuy: params.isBuy,
        maxLeverage: assetInfo.maxLeverage,
      });
      transferInfo = hip3Result.transferInfo;
    }

    return {
      accountContext,
      assetId,
      szDecimals: assetInfo.szDecimals,
      formattedSize,
      ladder,
      builder,
      dexName,
      network,
      transferInfo,
      userAddress,
      leverageGuard,
    };
  }

  /**
   * The venue's minimum value for a single order, in USD.
   *
   * @returns The minimum for the network this provider is pointed at.
   */
  #getMinimumOrderSize(): number {
    return this.#clientService.isTestnetMode()
      ? TRADING_DEFAULTS.amount.testnet
      : TRADING_DEFAULTS.amount.mainnet;
  }

  /**
   * Build a scale placement's rungs and check them as the venue will see them.
   *
   * Three things can only be decided once the asset's precision is known, and
   * all of them are decided here rather than after the order is on its way:
   *
   * - **Prices collapse.** Two distinct rung prices can round onto the same
   *   venue-formatted price, which would submit several orders at one price
   *   instead of a ladder spanning the requested range.
   * - **Slices are not the average.** `splitScaleSizes` floors onto the size
   *   grid, and a `scaleSkew` weights the rungs along the ladder on top of that,
   *   so no rung carries the average slice the pre-network check in
   *   `validateOrder` approximates with.
   * - **The cheapest rung decides.** Each rung is an independent order, so the
   *   venue applies its per-order minimum to the smallest slice at the lowest
   *   price, not to the ladder's total.
   *
   * @param options - Ladder inputs.
   * @param options.params - Order parameters.
   * @param options.szDecimals - The asset's size and price precision.
   * @param options.finalPositionSize - Total size to spread across the rungs.
   * @returns The rungs, exactly as they will be submitted.
   */
  #buildScaleLadder(options: {
    params: OrderParams;
    szDecimals: number;
    finalPositionSize: number;
  }): ScaleLadder {
    const { params, szDecimals, finalPositionSize } = options;
    const { scaleMinPrice, scaleMaxPrice, scaleNumOrders } = params;
    if (scaleMinPrice === undefined || scaleMaxPrice === undefined) {
      throw new Error(PERPS_ERROR_CODES.ORDER_SCALE_RANGE_REQUIRED);
    }
    if (scaleNumOrders === undefined) {
      throw new Error(PERPS_ERROR_CODES.ORDER_SCALE_COUNT_INVALID);
    }

    const prices = normalizeHyperLiquidScalePriceLadder({
      minPrice: parseFloat(scaleMinPrice),
      maxPrice: parseFloat(scaleMaxPrice),
      count: scaleNumOrders,
      szDecimals,
    });

    // Throws ORDER_SCALE_SIZE_TOO_SMALL when a rung would round to nothing,
    // which a skew weighted far enough from even can do on its own.
    const sizes = splitScaleSizes({
      totalSize: finalPositionSize,
      count: scaleNumOrders,
      szDecimals,
      skew: params.scaleSkew,
    });

    const minimumOrderSize = this.#getMinimumOrderSize();
    const cheapestRungNotional = Math.min(
      ...sizes.map(
        (size, index) => parseFloat(size) * parseFloat(prices[index]),
      ),
    );
    if (cheapestRungNotional < minimumOrderSize) {
      throw new Error(PERPS_ERROR_CODES.ORDER_SCALE_NOTIONAL_TOO_SMALL);
    }

    return { prices, sizes };
  }

  /**
   * Submit a TWAP through HyperLiquid's dedicated TWAP action.
   *
   * A TWAP is not an order on the book, so it does not go through the `order`
   * action, carries no builder fee, and comes back identified by a `twapId`
   * rather than an `oid`. That ID is the handle `cancelOrder` needs.
   *
   * @param params - Order parameters.
   * @param context - Prepared asset and sizing context.
   * @param generation - Teardown generation captured before preparation.
   * @returns A promise that resolves to the result.
   */
  async #placeTwapOrder(
    params: OrderParams,
    context: StrategyPlacementContext,
    generation: number,
  ): Promise<OrderResult> {
    const { accountContext, assetId, formattedSize } = context;
    const durationMinutes = params.twapDuration;
    if (durationMinutes === undefined) {
      throw new Error(PERPS_ERROR_CODES.ORDER_TWAP_DURATION_REQUIRED);
    }
    if (
      !Number.isSafeInteger(durationMinutes) ||
      durationMinutes < HYPERLIQUID_TWAP_LIMITS.MinDurationMinutes ||
      durationMinutes > HYPERLIQUID_TWAP_LIMITS.MaxDurationMinutes
    ) {
      throw new Error(PERPS_ERROR_CODES.ORDER_TWAP_DURATION_INVALID);
    }
    const exchangeClient = this.#getAccountGuardedExchangeClient(
      accountContext,
      'TWAP order dispatch',
      { leverageGuard: context.leverageGuard },
    );
    const rollbackClient = this.#getRollbackExchangeClient(accountContext);

    this.#deps.debugLogger.log('Submitting TWAP order', {
      symbol: params.symbol,
      assetId,
      size: formattedSize,
      durationMinutes,
      randomize: params.twapRandomize ?? false,
    });

    await this.#assertNoKnownUnsupportedAccount(
      accountContext,
      'TWAP order submission',
    );
    const result = await this.#executeWithOrderLeverageRetry(
      context.leverageGuard,
      async () =>
        await exchangeClient.twapOrder({
          twap: {
            a: assetId,
            b: params.isBuy,
            s: formattedSize,
            r: params.reduceOnly ?? false,
            m: durationMinutes,
            t: params.twapRandomize ?? false,
          },
        }),
    );

    if (result.status !== 'ok') {
      throw new Error(`TWAP order failed: ${JSON.stringify(result)}`);
    }

    const status: unknown = result.response?.data?.status;
    if (!isStatusObject(status)) {
      throw new Error('TWAP order rejected');
    }

    const rawError =
      typeof status.error === 'string' ? status.error : 'TWAP order rejected';
    const { running } = status;
    if (
      !isStatusObject(running) ||
      typeof running.twapId !== 'number' ||
      !Number.isSafeInteger(running.twapId) ||
      running.twapId < 0
    ) {
      throw new Error(rawError);
    }

    const orderId = running.twapId.toString();
    if (generation !== this.#strategyGeneration) {
      let remainsLive = true;
      try {
        await this.#assertRollbackAccountWritable(accountContext);
        const cancelResult = await rollbackClient.twapCancel({
          a: assetId,
          t: running.twapId,
        });
        const cancelStatus: unknown = cancelResult.response?.data?.status;
        // A rejected agent is dropped and reported; the TWAP stays live.
        if (
          isStatusObject(cancelStatus) &&
          typeof cancelStatus.error === 'string'
        ) {
          await this.#evictRejectedAgent(
            createStatusError(cancelStatus.error, cancelResult),
          );
        }
        remainsLive =
          classifyCancelStatus(cancelStatus) === CancelChildOutcome.Refused;
      } catch (error) {
        // A rejected agent is dropped and reported; the TWAP stays live.
        await this.#evictRejectedAgent(error);
        this.#deps.debugLogger.log(
          'Stale TWAP placement could not be retracted',
          {
            error: ensureError(
              error,
              'HyperLiquidProvider.placeTwapOrder.retract',
            ).message,
            orderId,
          },
        );
      }
      return createErrorResult(
        new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE),
        {
          success: false,
          submittedSize: formattedSize,
          ...(remainsLive && { orderId }),
        },
      );
    }

    return {
      success: true,
      orderId,
      submittedSize: formattedSize,
    };
  }

  /**
   * Fan a scale placement out into one batch of resting limit orders.
   *
   * The whole ladder goes in a single `order` action, which is one round trip
   * and one signature rather than one per rung. It is **not** atomic: an `na`
   * grouping evaluates each entry independently. Accepted rungs remain live and
   * are returned to the caller when another rung is rejected.
   *
   * @param params - Order parameters.
   * @param context - Prepared asset and sizing context.
   * @param generation - Teardown generation captured before preparation.
   * @returns A promise that resolves to the result.
   */
  async #placeScaleOrder(
    params: OrderParams,
    context: StrategyPlacementContext,
    generation: number,
  ): Promise<OrderResult> {
    const { accountContext, assetId, formattedSize, ladder, builder } = context;
    // Built and validated in `#prepareStrategyPlacement`, before anything was
    // signed, so what is submitted here is exactly what the minimums were
    // applied to.
    if (!ladder) {
      throw new Error(PERPS_ERROR_CODES.ORDER_SCALE_RANGE_REQUIRED);
    }
    const { prices, sizes } = ladder;
    const count = prices.length;
    const { clientOrderIds: ladderClientOrderIds } =
      createScaleOrderIdentity(count);

    // Marked here rather than at submission so the ids recorded for
    // cancel-by-cloid are exactly the ids the venue received. Marking keeps the
    // Scale group marker and the rung index, so the group stays recoverable.
    const orders: SDKOrderParams[] = this.#applySubscriptionCloid(
      prices.map((price, index) => ({
        a: assetId,
        b: params.isBuy,
        p: price,
        s: sizes[index],
        r: params.reduceOnly ?? false,
        t: { limit: { tif: 'Gtc' as const } },
        c: ladderClientOrderIds[index],
      })),
      // These ids were generated a few lines above, so they are ours to stamp.
      new Set(ladderClientOrderIds),
    );
    const clientOrderIds: Hex[] = orders.map((order, index) =>
      order.c === undefined ? ladderClientOrderIds[index] : (order.c as Hex),
    );
    // Derived from the submitted ids, not from the pre-marking identity: the
    // group is recovered from open orders by reading their cloids, so tracking
    // it under any other key would register the same ladder twice.
    const groupId =
      readScaleGroupId(clientOrderIds[0]) ??
      `scale:${clientOrderIds[0].slice(2, -2)}`;

    this.#deps.debugLogger.log('Submitting scale ladder', {
      symbol: params.symbol,
      assetId,
      count,
      prices: orders.map((order) => order.p),
      sizes,
    });

    const exchangeClient = this.#getAccountGuardedExchangeClient(
      accountContext,
      'Scale order dispatch',
      { leverageGuard: context.leverageGuard },
    );
    const rollbackClient = this.#getRollbackExchangeClient(accountContext);
    let result: ScaleBulkOrderResponse;
    let thrownBulkOrderError: HyperliquidError | undefined;
    try {
      await this.#assertNoKnownUnsupportedAccount(
        accountContext,
        'Scale order submission',
      );
      result = await this.#executeWithOrderLeverageRetry(
        context.leverageGuard,
        async () =>
          await exchangeClient.order({
            orders,
            grouping: 'na',
            ...(builder && { builder }),
          }),
      );
    } catch (error) {
      const bulkResponse = getScaleBulkOrderResponseFromError(error, count);
      if (!bulkResponse) {
        throw error;
      }
      result = bulkResponse;
      thrownBulkOrderError = error as HyperliquidError;
    }

    const rawStatuses = result.response?.data?.statuses;
    const statuses = Array.isArray(rawStatuses) ? rawStatuses : [];
    const isMultiSigRequired = this.#recordUnsupportedAccountFromStatuses(
      statuses,
      result,
      accountContext,
    );
    const outcomes = Array.from({ length: count }, (_unused, index) =>
      parseScaleBulkOrderStatus(statuses[index]),
    );
    const acceptedCount = outcomes.filter(
      (outcome) => outcome?.kind === 'accepted',
    ).length;
    const everyStatusClassified = outcomes.every(
      (outcome) => outcome !== undefined,
    );
    const rejectedCount = outcomes.filter(
      (outcome) => outcome?.kind === 'error',
    ).length;
    const acceptedRungs = outcomes.flatMap((outcome, index) =>
      outcome?.kind === 'accepted'
        ? [
            {
              outcome,
              price: prices[index],
              size: sizes[index],
            },
          ]
        : [],
    );
    const restingChildOrderIds = acceptedRungs.flatMap((rung) =>
      rung.outcome.state === 'resting' ? [rung.outcome.orderId] : [],
    );
    // Waiting rungs have no exchange order ID and cannot be recovered after
    // the in-memory Scale group registry is cleared on disconnect.
    const hasWaitingRungs = acceptedRungs.some(
      (rung) =>
        rung.outcome.state === 'waitingForFill' ||
        rung.outcome.state === 'waitingForTrigger',
    );
    const cleanupClientOrderIds = outcomes.flatMap((outcome, index) =>
      outcome?.kind === 'error' || outcome?.state === 'resting'
        ? []
        : [clientOrderIds[index]],
    );
    const acceptedChildren: ScaleOrderChild[] = acceptedRungs.map(
      ({ outcome }) =>
        outcome.state === 'resting' || outcome.state === 'filled'
          ? { orderId: outcome.orderId, state: outcome.state }
          : { state: outcome.state },
    );
    const acceptedSize = acceptedRungs.reduce(
      (total, rung) => total.plus(rung.size),
      new BigNumber(0),
    );
    const acceptedNotional = acceptedRungs.reduce(
      (total, rung) => total.plus(new BigNumber(rung.size).times(rung.price)),
      new BigNumber(0),
    );
    const filledRungs = acceptedRungs.flatMap((rung) =>
      rung.outcome.state === 'filled'
        ? [{ ...rung, outcome: rung.outcome }]
        : [],
    );
    const filledSize = filledRungs.reduce(
      (total, rung) => total.plus(rung.outcome.filledSize),
      new BigNumber(0),
    );
    const executedNotional = filledRungs.reduce(
      (total, rung) =>
        total.plus(
          new BigNumber(rung.outcome.filledSize).times(
            rung.outcome.averagePrice,
          ),
        ),
      new BigNumber(0),
    );
    const acceptedResult = {
      childOrderIds: restingChildOrderIds,
      submittedSize: formattedSize,
      acceptedSize: acceptedSize.toFixed(),
      ...(acceptedSize.gt(0) && {
        weightedAverageLimitPrice: acceptedNotional
          .dividedBy(acceptedSize)
          .toFixed(),
      }),
      acceptedChildren,
      ...(filledSize.gt(0) && {
        filledSize: filledSize.toFixed(),
        averagePrice: executedNotional.dividedBy(filledSize).toFixed(),
      }),
    } satisfies Partial<OrderResult>;
    const buildAcceptedResult = (): OrderResult => ({
      success: true,
      orderId: groupId,
      ...acceptedResult,
    });
    const cancelNonRejectedOrders = async (): Promise<{
      orderIds: string[];
      clientOrderIds: Hex[];
    }> => {
      try {
        await this.#assertRollbackAccountWritable(accountContext);
      } catch (error) {
        this.#deps.debugLogger.log(
          'Scale placement rollback not signed after its account context changed',
          {
            error: ensureError(
              error,
              'HyperLiquidProvider.placeScaleOrder.rollback',
            ).message,
            groupId,
          },
        );
        return {
          orderIds: restingChildOrderIds,
          clientOrderIds: cleanupClientOrderIds,
        };
      }
      const [orderIds, pendingClientOrderIds] = await Promise.all([
        this.#cancelOrderRequests(
          rollbackClient,
          restingChildOrderIds.map((orderId) => ({
            a: assetId,
            o: Number(orderId),
          })),
        ),
        this.#cancelOrderCloidRequests(
          rollbackClient,
          cleanupClientOrderIds.map((clientOrderId) => ({
            asset: assetId,
            cloid: clientOrderId,
          })),
        ),
      ]);
      return {
        orderIds: orderIds.map(String),
        clientOrderIds: pendingClientOrderIds,
      };
    };

    if (thrownBulkOrderError !== undefined) {
      const isRecoverablePartial =
        everyStatusClassified && acceptedCount > 0 && rejectedCount > 0;
      if (!isRecoverablePartial) {
        if (!everyStatusClassified) {
          await cancelNonRejectedOrders();
        }
        throw thrownBulkOrderError;
      }
    }

    if (generation !== this.#strategyGeneration) {
      const remaining = await cancelNonRejectedOrders();
      if (
        remaining.orderIds.length > 0 ||
        remaining.clientOrderIds.length > 0
      ) {
        this.#scaleOrderGroups.set(groupId, {
          symbol: params.symbol,
          ...remaining,
        });
      }
      return createErrorResult(
        new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE),
        {
          success: false,
          ...acceptedResult,
          ...(remaining.orderIds.length > 0 ||
          remaining.clientOrderIds.length > 0
            ? { orderId: groupId }
            : {}),
          childOrderIds: remaining.orderIds,
        },
      );
    }

    if (
      result.status !== 'ok' ||
      statuses.length !== count ||
      acceptedCount !== count ||
      hasWaitingRungs
    ) {
      this.#deps.debugLogger.log('Scale ladder was not fully accepted', {
        accepted: acceptedCount,
        filled: filledRungs.length,
        resting: restingChildOrderIds.length,
        requested: count,
        statuses,
      });
      const isValidPartial =
        result.status === 'ok' &&
        statuses.length === count &&
        everyStatusClassified &&
        !hasWaitingRungs &&
        acceptedCount > 0 &&
        rejectedCount > 0;
      if (isValidPartial) {
        this.#scaleOrderGroups.set(groupId, {
          symbol: params.symbol,
          orderIds: restingChildOrderIds,
          clientOrderIds: [],
        });
        return buildAcceptedResult();
      }
      const remaining = await cancelNonRejectedOrders();
      if (
        remaining.orderIds.length > 0 ||
        remaining.clientOrderIds.length > 0
      ) {
        this.#scaleOrderGroups.set(groupId, {
          symbol: params.symbol,
          ...remaining,
        });
        return createErrorResult(
          new Error(PERPS_ERROR_CODES.ORDER_STRATEGY_CANCEL_INCOMPLETE),
          {
            success: false,
            orderId: groupId,
            ...acceptedResult,
            childOrderIds: remaining.orderIds,
          },
        );
      }

      if (acceptedCount > 0) {
        return createErrorResult(new Error(PERPS_ERROR_CODES.ORDER_REJECTED), {
          success: false,
          ...acceptedResult,
          childOrderIds: [],
        });
      }

      throw new Error(
        isMultiSigRequired
          ? PERPS_ERROR_CODES.EXCHANGE_MULTI_SIG_REQUIRED
          : PERPS_ERROR_CODES.ORDER_REJECTED,
      );
    }

    this.#scaleOrderGroups.set(groupId, {
      symbol: params.symbol,
      orderIds: restingChildOrderIds,
      clientOrderIds: [],
    });
    return buildAcceptedResult();
  }

  /**
   * Place a chase's first order and register the session that follows it.
   *
   * Split from the routing above so the concurrency reservation there wraps
   * every await in one `try`/`finally`.
   *
   * @param params - Order parameters.
   * @param context - Prepared asset and sizing context.
   * @param generation - Teardown generation captured before any await.
   * @returns A promise that resolves to the result.
   */
  async #startChaseSession(
    params: OrderParams,
    context: StrategyPlacementContext,
    generation: number,
  ): Promise<OrderResult> {
    const { accountContext, assetId, szDecimals, formattedSize, builder } =
      context;
    // Captured now, alongside the builder fee and for the same reason: the fee
    // resolution behind it is cleared when the caller's `placeOrder` returns,
    // which for a chase is before any replacement runs.
    const marksSubscriptionCloid = this.#isSubscriptionFeeSource();

    // The preamble is several round trips long. A disconnect during it has
    // already torn down everything this session would run on, so the chase
    // stops here rather than reading the book and putting a fresh order on it
    // for a provider that no longer exists.
    if (generation !== this.#strategyGeneration) {
      throw new Error(PERPS_ERROR_CODES.ORDER_CHASE_ABANDONED);
    }

    let quotePrice = await this.#getChaseQuotePrice({
      symbol: params.symbol,
      isBuy: params.isBuy,
      szDecimals,
    });
    if (
      quotePrice === CHASE_ORDER_STATUS_UNAVAILABLE ||
      typeof quotePrice !== 'string'
    ) {
      // A first placement has no child whose terminal state could be read.
      throw new Error(PERPS_ERROR_CODES.ORDER_CHASE_TOUCH_UNAVAILABLE);
    }

    // The book read is a round trip of its own, so the check above does not
    // cover it. Re-checked here, immediately before the only statement that
    // signs anything: every await on this path is now followed by a refusal
    // before the next one, leaving one window that cannot be closed from here
    // — a disconnect arriving while the submission itself is in flight, which
    // the check after it handles.
    if (generation !== this.#strategyGeneration) {
      throw new Error(PERPS_ERROR_CODES.ORDER_CHASE_ABANDONED);
    }

    const placingClient = this.#getAccountGuardedExchangeClient(
      accountContext,
      'Chase initial placement dispatch',
      { leverageGuard: context.leverageGuard },
    );
    // Capture the cleanup client now because disconnect drops the service's
    // client reference. Its fence can retract the order after teardown if the
    // same account and network are still selected.
    const rollbackClient = this.#getRollbackExchangeClient(accountContext);

    let orderId: string | undefined;
    // Set when the last allowed attempt was a confirmed would-cross refusal:
    // nothing rested, so the session registers waiting and the scheduler owns
    // the retry instead of the foreground placement.
    let waitingAfterRefusal = false;
    for (
      let attempt = 1;
      attempt <= CHASE_ORDER_CONFIG.InitialPlacementAttempts;
      attempt += 1
    ) {
      try {
        orderId = await this.#restChaseOrder({
          assetId,
          isBuy: params.isBuy,
          price: quotePrice,
          size: formattedSize,
          reduceOnly: params.reduceOnly ?? false,
          builder,
          marksSubscriptionCloid,
          accountContext,
          exchangeClient: placingClient,
          leverageGuard: context.leverageGuard,
        });
        break;
      } catch (error) {
        const wouldCross = isPostOnlyWouldCrossError(error);
        if (!wouldCross && !isRetryableChasePlacementError(error)) {
          throw error;
        }
        if (attempt === CHASE_ORDER_CONFIG.InitialPlacementAttempts) {
          if (!wouldCross) {
            throw error;
          }
          if (generation !== this.#strategyGeneration) {
            throw new Error(PERPS_ERROR_CODES.ORDER_CHASE_ABANDONED);
          }
          // Three confirmed would-cross refusals are not a failure: no
          // attempt rested anything, so the session goes on waiting and
          // reprices the full size from the latest book on its next tick.
          // Releasing the placement here keeps a pending first rest from
          // starving its own scheduler or other chases.
          waitingAfterRefusal = true;
          break;
        }
        if (generation !== this.#strategyGeneration) {
          throw new Error(PERPS_ERROR_CODES.ORDER_CHASE_ABANDONED);
        }
        const refreshedQuote = await this.#getChaseQuotePrice({
          symbol: params.symbol,
          isBuy: params.isBuy,
          szDecimals,
        });
        if (
          refreshedQuote === CHASE_ORDER_STATUS_UNAVAILABLE ||
          typeof refreshedQuote !== 'string'
        ) {
          throw new Error(PERPS_ERROR_CODES.ORDER_CHASE_TOUCH_UNAVAILABLE);
        }
        if (generation !== this.#strategyGeneration) {
          throw new Error(PERPS_ERROR_CODES.ORDER_CHASE_ABANDONED);
        }
        quotePrice = refreshedQuote;
      }
    }
    if (!orderId && !waitingAfterRefusal) {
      throw new Error(PERPS_ERROR_CODES.ORDER_CHASE_TOUCH_UNAVAILABLE);
    }

    const intervalMs =
      params.chaseIntervalMs ?? CHASE_ORDER_CONFIG.DefaultIntervalMs;
    const sessionId = generatePerpsId('chase');
    const session: ChaseSession = {
      accountContext,
      symbol: params.symbol,
      assetId,
      isBuy: params.isBuy,
      size: formattedSize,
      originalSize: formattedSize,
      szDecimals,
      reduceOnly: params.reduceOnly ?? false,
      orderId: orderId ?? null,
      replacingOrderId: null,
      retryingOrderId: null,
      pendingReplacement: null,
      pendingInitialPlacement: !orderId,
      settledReported: false,
      restingPrice: quotePrice,
      arrivalPrice: quotePrice,
      startedAt: Date.now(),
      maxDistanceBps: params.chaseMaxDistanceBps,
      intervalMs,
      lastSnapshotSizeRefreshAt: 0,
      builder,
      marksSubscriptionCloid,
      deadline:
        params.chaseMaxDurationMs === undefined
          ? Number.POSITIVE_INFINITY
          : Date.now() + params.chaseMaxDurationMs,
      maxRepricings: params.chaseMaxRepricings ?? Number.POSITIVE_INFINITY,
      repricings: 0,
      replacementRefusals: 0,
      replacementRetryDue: !orderId,
      timer: null,
      active: true,
      status: CHASE_ORDER_STATUS.Active,
    };
    // A disconnect landed while the submission was in flight — the one window
    // the checks above cannot close. The order rested, but no strategy is
    // running behind it and no handle names it, so this placement is reported
    // as a failure. That makes the resting order an orphan: the caller is told
    // the chase failed, nothing refreshes the caches a successful placement
    // would have invalidated, and the exchange id is only usable for as long as
    // the provider stays pointed at the account that placed it — a disconnect
    // is usually followed by an account or network switch, after which handing
    // the id back is no remedy at all. The captured rollback client remains
    // usable after teardown and checks the signing identity before cancellation.
    // Best-effort still: a context change or closing transport falls back to
    // reporting the live id.
    if (generation !== this.#strategyGeneration) {
      if (!orderId) {
        // The waiting session owns no child, so there is nothing to retract.
        throw new Error(PERPS_ERROR_CODES.ORDER_CHASE_ABANDONED);
      }
      this.#deps.debugLogger.log('Chase placement outlived its provider', {
        orderId,
        restingPrice: quotePrice,
      });

      const outcome = await this.#retractOrphanedChaseOrder(
        session,
        rollbackClient,
      );
      return createErrorResult(
        new Error(PERPS_ERROR_CODES.ORDER_CHASE_ABANDONED),
        {
          success: false,
          // Reported only when the retraction did not take. Naming an order
          // that is no longer on the book would send the caller to cancel
          // something already gone; naming one that still rests is the only
          // route left to it.
          ...(outcome === CancelChildOutcome.Refused
            ? { childOrderIds: [orderId] }
            : {}),
          submittedSize: formattedSize,
        },
      );
    }

    this.#chaseSessions.set(sessionId, session);
    this.#scheduleChaseTick(sessionId);
    this.#notifyChaseChange();

    if (!orderId) {
      this.#deps.debugLogger.log('Chase session waiting for its first rest', {
        sessionId,
        symbol: params.symbol,
        restingPrice: quotePrice,
        intervalMs,
      });
      // A confirmed would-cross refusal left the session waiting: the handle
      // is live and cancelable now, with no child resting and no child ID to
      // report. The next tick reprices from the latest book. `placement`
      // tells consumers this is strategy acceptance, not a venue one.
      return {
        success: true,
        orderId: sessionId,
        childOrderIds: [],
        placement: 'waiting',
        submittedSize: formattedSize,
      };
    }

    this.#deps.debugLogger.log('Chase session started', {
      sessionId,
      symbol: params.symbol,
      orderId,
      restingPrice: quotePrice,
      intervalMs,
    });

    return {
      success: true,
      orderId: sessionId,
      childOrderIds: [orderId],
      submittedSize: formattedSize,
    };
  }

  /**
   * Read the price a chase must rest at: the best bid for a buy, the best ask
   * for a sell.
   *
   * The touch, not the mid: a post-only order priced at the mid would either
   * cross or be rejected, and a chase that never rests at the front of the
   * queue is not chasing anything.
   *
   * @param params - The lookup parameters.
   * @param params.symbol - Market to read.
   * @param params.isBuy - Which side the chase rests on.
   * @param params.szDecimals - Asset size precision, for price formatting.
   * @param params.own - The chase's own resting order, excluded from the book.
   * @param params.own.orderId - Exchange ID of that order.
   * @param params.own.price - Price that order rests at.
   * @param params.own.size - Size it was last placed for.
   * @returns The formatted price, a terminal child result, or the status
   * unavailable sentinel when the child may still be live.
   */
  async #getChaseQuotePrice(params: {
    symbol: string;
    isBuy: boolean;
    szDecimals: number;
    /** The chase's own resting order, excluded from the book it reads. */
    own?: { orderId: string; price: string; size: string };
  }): Promise<
    string | ChaseTerminalResolution | typeof CHASE_ORDER_STATUS_UNAVAILABLE
  > {
    const { symbol, isBuy, szDecimals, own } = params;

    const book = await this.#clientService.getInfoClient().l2Book({
      coin: symbol,
    });

    // `levels` is [bids, asks], each best-first.
    const ownSide = book?.levels?.[isBuy ? 0 : 1];
    const netting = await this.#resolveOwnRestingSizes({
      symbol,
      isBuy,
      callerOrderId: own?.orderId,
      ownSide,
    });
    if (
      netting === CHASE_ORDER_STATUS_UNAVAILABLE ||
      !(netting instanceof Map)
    ) {
      return netting;
    }

    const bestBid = readBestExternalPrice(book?.levels?.[0], netting);
    const bestAsk = readBestExternalPrice(book?.levels?.[1], netting);

    if (bestBid === null || bestAsk === null) {
      throw new Error(PERPS_ERROR_CODES.ORDER_CHASE_TOUCH_UNAVAILABLE);
    }

    return computeChaseQuotePrice({ bestBid, bestAsk, isBuy, szDecimals });
  }

  /**
   * Rest one post-only order for a chase and return its exchange ID.
   *
   * @param params - The placement parameters.
   * @param params.assetId - Resolved asset ID.
   * @param params.isBuy - Order side.
   * @param params.price - Formatted limit price.
   * @param params.size - Formatted size.
   * @param params.reduceOnly - Whether the order may only reduce a position.
   * @param params.builder - Builder context captured when the session started.
   * @param params.marksSubscriptionCloid - Whether to mark the cloid, captured
   * when the session started. Passed explicitly rather than read live: a
   * replacement runs long after the fee resolution behind it was cleared.
   * @param params.exchangeClient - Guarded client for this placement.
   * @param params.leverageGuard - Leverage guard to re-verify before dispatch.
   * @param params.onDispatch - Retain the tick child ID only once its write can reach the venue.
   * @param params.accountContext - Account/network/lifecycle captured by the
   * action that owns the chase.
   * @returns The resting order's exchange ID.
   */
  async #restChaseOrder(
    params: {
      assetId: number;
      isBuy: boolean;
      price: string;
      size: string;
      reduceOnly: boolean;
      builder?: BuilderOrderContext;
      marksSubscriptionCloid?: boolean;
      accountContext: AccountSupportContext;
    } & (
      | { exchangeClient: ExchangeClient; leverageGuard?: OrderLeverageGuard }
      | { onDispatch: (cloid: string) => void }
    ),
  ): Promise<string> {
    await this.#assertAccountSupported(params.accountContext);
    const markedOrders = this.#applySubscriptionCloid(
      [
        {
          a: params.assetId,
          b: params.isBuy,
          p: params.price,
          s: params.size,
          r: params.reduceOnly,
          // Post-only: a chase adds liquidity at the touch. Crossing would
          // end the chase on its first tick at a worse price than resting.
          t: { limit: { tif: 'Alo' as const } },
        },
      ],
      undefined,
      params.marksSubscriptionCloid,
    );
    let client: ExchangeClient;
    if ('exchangeClient' in params) {
      client = params.exchangeClient;
    } else {
      const [child] = markedOrders;
      const cloid = child.c ?? createUnmarkedCloid();
      child.c = cloid;
      client = this.#getAccountGuardedExchangeClient(
        params.accountContext,
        'Chase replacement dispatch',
        { onBeforeTransportDispatch: () => params.onDispatch(cloid) },
      );
    }
    const result = await this.#executeWithOrderLeverageRetry(
      'exchangeClient' in params ? params.leverageGuard : undefined,
      async () =>
        await client.order({
          orders: markedOrders,
          grouping: 'na',
          ...(params.builder && { builder: params.builder }),
        }),
    );

    if (result.status !== 'ok') {
      throw createStatusError(
        `Chase order failed: ${JSON.stringify(result)}`,
        result,
      );
    }

    const orderId = this.#readOrderIdFromStatus(
      result.response?.data?.statuses?.[0],
    );
    if (!orderId) {
      throw createStatusError(
        `Chase order rejected: ${JSON.stringify(result.response?.data)}`,
        result,
      );
    }

    return orderId;
  }

  /**
   * Schedule the next tick of a chase session.
   *
   * @param sessionId - Session to advance.
   */
  #scheduleChaseTick(sessionId: string): void {
    const session = this.#chaseSessions.get(sessionId);
    if (!session?.active || session.timer !== null) {
      return;
    }

    const timer = setTimeout(() => {
      session.timer = null;
      this.#chaseTickQueue = this.#chaseTickQueue
        .then(() => this.#runChaseTick(sessionId))
        .catch(async (error: unknown) => {
          const failedSession = this.#chaseSessions.get(sessionId);
          const accountUnsupported = failedSession
            ? this.#recordUnsupportedAccountFromError(
                error,
                failedSession.accountContext,
              )
            : false;
          if (accountUnsupported) {
            this.#stopChaseSession(sessionId);
            this.#deps.debugLogger.log(
              'Chase stopped after account support correction',
              { sessionId },
            );
            return;
          }
          // A rejected agent is dropped so the next tick asks for another.
          await this.#evictRejectedAgent(error);
          // Resolve the shared queue after every failure. Otherwise one
          // rejected tick prevents all later ticks and teardown from running.
          this.#deps.debugLogger.log('Chase tick failed', {
            sessionId,
            error: ensureError(error, 'HyperLiquidProvider.chaseTick').message,
          });
          this.#recoverFailedChaseTick(sessionId);
        })
        .then(() => this.#notifyChaseChange());
    }, session.intervalMs);

    // Node keeps the process alive for a pending timer; a background chase is
    // not a reason to hold an exiting process open. React Native's timers have
    // no `unref`, hence the guard.
    timer.unref?.();
    session.timer = timer;
  }

  /** Pause scheduled background work while a foreground Chase is submitted. */
  #pauseChaseTicksForPlacement(): void {
    for (const session of this.#chaseSessions.values()) {
      if (session.timer) {
        clearTimeout(session.timer);
        session.timer = null;
      }
    }
  }

  /** Restart the polling cadence after all foreground placements settle. */
  #resumeChaseTicksAfterPlacement(): void {
    for (const [sessionId, session] of this.#chaseSessions) {
      if (session.active && !session.timer) {
        this.#scheduleChaseTick(sessionId);
      }
    }
  }

  /**
   * Decide what a session does after one of its ticks threw.
   *
   * Two outcomes, told apart by whether the session still owns a resting order:
   *
   * - It does — the failure was a book read or a refused cancel, and the order
   *   is untouched. The chase keeps going; the deadline check at the top of the
   *   next tick ends it if the window has since closed. Letting a transient
   *   error end the chase would strand a live order under a session that still
   *   claimed to be re-pricing it.
   * - It does not — the tick cancelled the order and then failed to rest its
   *   replacement, so nothing is on the book. There is nothing left to chase and
   *   nothing left to cancel, so the session ends here. Leaving it `active` would
   *   report a live chase with no timer, and every later cancel would try to
   *   cancel the dead order and keep the handle forever.
   *
   * A session waiting to retry a refused replacement also owns no order, but
   * its tick failed before placing anything, so it keeps going like the first
   * case.
   *
   * @param sessionId - Session whose tick failed.
   */
  #recoverFailedChaseTick(sessionId: string): void {
    const session = this.#chaseSessions.get(sessionId);
    if (!session?.active) {
      return;
    }

    if (session.orderId === null && !session.replacementRetryDue) {
      session.active = false;
      session.status = CHASE_ORDER_STATUS.Failed;
      this.#reportWaitingSessionEnded(sessionId, session);
      this.#deps.debugLogger.log('Chase ended with nothing resting', {
        sessionId,
      });
      this.#rebalanceChaseSession(session).catch((error: unknown) => {
        this.#deps.debugLogger.log('Chase collateral cleanup failed', {
          sessionId,
          error: ensureError(
            error,
            'HyperLiquidProvider.recoverFailedChaseTick',
          ).message,
        });
      });
      return;
    }

    this.#scheduleChaseTick(sessionId);
  }

  /**
   * Advance one chase session: re-price if the touch has moved, stop if the
   * window has closed.
   *
   * @param sessionId - Session to advance.
   */
  async #runChaseTick(sessionId: string): Promise<void> {
    const session = this.#chaseSessions.get(sessionId);
    if (!session?.active) {
      return;
    }

    // Give a new Chase placement priority over background cancel/replace
    // traffic. With several active sessions, their signed mutations can
    // otherwise overlap the placement preamble and trip the SDK transport's
    // circuit breaker before the new order reaches the venue. Deferring one
    // polling interval leaves every existing child resting as a valid ALO and
    // preserves the venue's five-session limit without increasing request
    // churn.
    if (this.#chasePlacementsInFlight > 0) {
      this.#scheduleChaseTick(sessionId);
      return;
    }

    if (Date.now() >= session.deadline) {
      // The window closed. A last order stays resting as an ordinary limit
      // order, so the `duration_reached` status itself carries that; a session
      // waiting to retry a confirmed would-cross refusal owns no child, and
      // ending it like one would read as a limit order that is not there.
      session.active = false;
      if (session.orderId === null) {
        session.status = CHASE_ORDER_STATUS.Canceled;
        session.stopReason = CHASE_ORDER_STATUS.DurationReached;
        this.#reportWaitingSessionEnded(sessionId, session);
      } else {
        session.status = CHASE_ORDER_STATUS.DurationReached;
      }
      this.#deps.debugLogger.log('Chase session window closed', { sessionId });
      await this.#rebalanceChaseSession(session);
      return;
    }

    const rawQuotePrice = await this.#getChaseQuotePrice({
      symbol: session.symbol,
      isBuy: session.isBuy,
      szDecimals: session.szDecimals,
      own: session.orderId
        ? {
            orderId: session.orderId,
            price: session.restingPrice,
            size: session.size,
          }
        : undefined,
    });

    if (typeof rawQuotePrice !== 'string') {
      // The order left the book without the loop seeing it. Preserve the venue
      // status so an external cancellation is not reported as a fill.
      session.orderId = null;
      session.active = false;
      session.status = rawQuotePrice.status;
      session.size = rawQuotePrice.remainingSize ?? '0';
      this.#reportWaitingSessionEnded(sessionId, session);
      this.#deps.debugLogger.log('Chase order ended between ticks', {
        sessionId,
        status: session.status,
      });
      await this.#rebalanceChaseSession(session);
      return;
    }
    if (rawQuotePrice === CHASE_ORDER_STATUS_UNAVAILABLE) {
      // The child may still be live. Leave it untouched and retry on the next
      // normal interval instead of permanently stranding the Chase after one
      // short status outage.
      this.#deps.debugLogger.log('Chase order status unavailable', {
        sessionId,
        orderId: session.orderId,
      });
      this.#scheduleChaseTick(sessionId);
      return;
    }

    const arrivalPrice = Number.parseFloat(session.arrivalPrice);
    const rawQuote = Number.parseFloat(rawQuotePrice);
    const adverseDistanceFromArrival = session.isBuy
      ? (rawQuote - arrivalPrice) / arrivalPrice
      : (arrivalPrice - rawQuote) / arrivalPrice;
    const boundaryDirection = session.isBuy ? 1 : -1;
    const maxDistanceRatio =
      session.maxDistanceBps === undefined
        ? undefined
        : session.maxDistanceBps / BASIS_POINTS_DIVISOR;
    const boundaryPrice =
      maxDistanceRatio === undefined
        ? undefined
        : arrivalPrice * (1 + boundaryDirection * maxDistanceRatio);
    let reachedMaxDistance =
      boundaryPrice !== undefined &&
      maxDistanceRatio !== undefined &&
      adverseDistanceFromArrival >= maxDistanceRatio;
    let quotePrice = rawQuotePrice;
    if (reachedMaxDistance && boundaryPrice !== undefined) {
      quotePrice = formatHyperLiquidPrice({
        price: boundaryPrice,
        szDecimals: session.szDecimals,
      });
      const formattedBoundary = Number.parseFloat(quotePrice);
      const overshootsBoundary = session.isBuy
        ? formattedBoundary > boundaryPrice
        : formattedBoundary < boundaryPrice;
      if (overshootsBoundary) {
        const tick = getPriceTick({
          price: boundaryPrice,
          szDecimals: session.szDecimals,
        });
        quotePrice = formatHyperLiquidPrice({
          price: session.isBuy
            ? formattedBoundary - tick
            : formattedBoundary + tick,
          szDecimals: session.szDecimals,
        });
      }
    }

    // The book read is a round trip, and a cancel arriving during it stops the
    // session. Without this re-check the tick would cancel and re-place the very
    // order the caller just asked to be rid of.
    if (!session.active) {
      return;
    }

    if (session.orderId === null) {
      // The venue refused the last attempt, so nothing rests and there is
      // nothing to cancel. A reached distance bound must not start another
      // retry cycle: stop here, before resting another child.
      if (reachedMaxDistance && session.maxDistanceBps !== undefined) {
        this.#stopChaseAtMaxDistance({
          sessionId,
          session,
          maxDistanceBps: session.maxDistanceBps,
          boundaryPrice: quotePrice,
        });
        await this.#rebalanceChaseSession(session);
        return;
      }
      // Rest the remainder at the touch just read.
      if (
        !(await this.#restChaseReplacement(
          sessionId,
          session,
          quotePrice,
          session.size,
        ))
      ) {
        return;
      }
    } else if (quotePrice !== session.restingPrice) {
      const outcome = await this.#cancelChaseChild(session);

      if (outcome === CancelChildOutcome.Refused) {
        if (!session.active) {
          // The caller that stopped the session still needs its resting ID.
          return;
        }
        // The exchange kept the order, so it is still resting at the old price.
        // Placing the replacement anyway would double the position. Leave it
        // alone and try again on the next tick, which is why this falls through
        // to the reschedule below rather than ending the session.
        this.#deps.debugLogger.log('Chase reprice cancel refused', {
          sessionId,
          orderId: session.orderId,
        });
        reachedMaxDistance = false;
      } else {
        const childOrderId = session.orderId;
        if (childOrderId === null) {
          // A snapshot already observed the child's terminal status.
          return;
        }
        session.replacingOrderId = childOrderId;
        session.orderId = null;

        // Sample after the cancel, so fills that landed during the round trip
        // count both toward a replacement and toward a concurrent user stop.
        let remainder: ChaseOrderRemainder;
        try {
          remainder = await this.#readOrderRemainder(
            childOrderId,
            CHASE_ORDER_STATUS_RETRY_COUNT,
          );
        } catch (error) {
          session.replacingOrderId = null;
          if (session.active && outcome === CancelChildOutcome.Cancelled) {
            throw error;
          }
          this.#deps.debugLogger.log('Chase order status unavailable', {
            sessionId,
            orderId: childOrderId,
            error: ensureError(error, 'HyperLiquidProvider.chaseRepriceStatus')
              .message,
          });
          if (session.active) {
            // The active chase lost its child and could not determine why.
            session.active = false;
            session.status = CHASE_ORDER_STATUS.Failed;
            await this.#rebalanceChaseSession(session);
          } else {
            // The user stopped this tick; don't publish a guessed ending.
            session.unresolvedOrderId = childOrderId;
          }
          return;
        }

        if (
          !session.active ||
          !this.#chaseSessions.has(sessionId) ||
          outcome === CancelChildOutcome.Gone
        ) {
          session.replacingOrderId = null;
          if (remainder.terminalStatus !== null) {
            session.status = remainder.terminalStatus;
            session.size = remainder.remainingSize ?? '0';
          } else if (outcome === CancelChildOutcome.Cancelled) {
            session.status = CHASE_ORDER_STATUS.Canceled;
            session.size = remainder.remainingSize ?? session.size;
          } else {
            // Gone rules out a replacement, not a fill. An open status cannot
            // distinguish a fill from a cancellation while the index catches up.
            session.status = CHASE_ORDER_STATUS.TerminationPending;
            session.unresolvedOrderId = childOrderId;
          }
          if (session.active) {
            session.active = false;
            await this.#rebalanceChaseSession(session);
          }
          return;
        }

        if (
          remainder.remainingSize === null ||
          (remainder.terminalStatus !== null &&
            remainder.terminalStatus !== CHASE_ORDER_STATUS.Canceled)
        ) {
          // Nothing is left to chase. Preserve whether the venue actually
          // confirmed a fill rather than labelling every zero remainder filled.
          session.replacingOrderId = null;
          session.active = false;
          session.size = remainder.remainingSize ?? '0';
          session.status =
            remainder.terminalStatus ?? CHASE_ORDER_STATUS.Failed;
          this.#reportWaitingSessionEnded(sessionId, session);
          this.#deps.debugLogger.log('Chase order has no remainder', {
            sessionId,
            status: session.status,
          });
          await this.#rebalanceChaseSession(session);
          return;
        }

        if (
          !(await this.#restChaseReplacement(
            sessionId,
            session,
            quotePrice,
            remainder.remainingSize,
          ))
        ) {
          return;
        }
      }
    }

    if (reachedMaxDistance && session.maxDistanceBps !== undefined) {
      this.#stopChaseAtMaxDistance({
        sessionId,
        session,
        maxDistanceBps: session.maxDistanceBps,
        boundaryPrice: session.restingPrice,
      });
      await this.#rebalanceChaseSession(session);
      return;
    }

    if (session.repricings >= session.maxRepricings) {
      session.active = false;
      session.status = CHASE_ORDER_STATUS.RepricingLimitReached;
      this.#reportWaitingSessionEnded(sessionId, session);
      this.#deps.debugLogger.log('Chase repricing cap reached', { sessionId });
      await this.#rebalanceChaseSession(session);
      return;
    }

    this.#scheduleChaseTick(sessionId);
  }

  /**
   * Rest a chase's remainder at a new price once its previous child is off the
   * book.
   *
   * Two venue outcomes no longer end the chase as failed:
   *
   * - A remainder worth less than the venue's per-order minimum cannot be placed
   *   at all — a partial fill can leave one size step under it. The chase ends
   *   filled, reporting the unfilled remainder, and nothing is submitted. A
   *   chase that has not filled at all ends failed instead, as it did when the
   *   venue refused the submission.
   * - A refusal the first placement would retry, such as a post-only order that
   *   would have matched because the touch moved during the round trip, leaves
   *   nothing resting. A confirmed would-cross refusal is retried without
   *   bound: the session stays active and the next tick rests the remainder at
   *   the touch it reads then. A retryable refusal that is not would-cross,
   *   such as an oracle-distance rejection, keeps its cap of
   *   `CHASE_ORDER_CONFIG.InitialPlacementAttempts` refusals in a row.
   *
   * Any other refusal, or one past that limit, still throws, and tick recovery
   * ends the session.
   *
   * @param sessionId - Session being re-priced.
   * @param session - The session itself.
   * @param price - Formatted price to rest at.
   * @param size - Formatted size still to chase.
   * @returns Whether the tick should go on to its stop checks: false when the
   * chase ended, was stopped or replaced during the round trip, or is waiting
   * for the next tick.
   */
  async #restChaseReplacement(
    sessionId: string,
    session: ChaseSession,
    price: string,
    size: string,
  ): Promise<boolean> {
    if (parseFloat(size) * parseFloat(price) < this.#getMinimumOrderSize()) {
      session.replacingOrderId = null;
      session.active = false;
      session.size = size;
      session.status =
        parseFloat(size) < parseFloat(session.originalSize)
          ? CHASE_ORDER_STATUS.Filled
          : CHASE_ORDER_STATUS.Failed;
      this.#reportWaitingSessionEnded(sessionId, session);
      this.#deps.debugLogger.log('Chase remainder below venue minimum', {
        sessionId,
        remainingSize: size,
        price,
        status: session.status,
      });
      await this.#rebalanceChaseSession(session);
      return false;
    }

    // Published *before* the placement starts, not from the promise it
    // returns: the window opens the moment `#restChaseOrder` is entered, so
    // deriving the marker from its return value would leave the synchronous
    // prefix of that call unguarded. A cancel arriving anywhere inside the
    // round trip now waits for the replacement to land instead of reading
    // the null `orderId` as "nothing rests", reporting success, and dropping
    // the handle while this call is still putting an order on the book.
    let settleReplacement: (() => void) | undefined;
    session.pendingReplacement = new Promise<void>((resolve) => {
      settleReplacement = resolve;
    });

    let submittedCloid: string | undefined;
    try {
      // Cleared first, so a refusal that ends the chase leaves no retry due.
      session.replacementRetryDue = false;
      session.orderId = await this.#restChaseOrder({
        assetId: session.assetId,
        isBuy: session.isBuy,
        price,
        size,
        reduceOnly: session.reduceOnly,
        builder: session.builder,
        onDispatch: (cloid) => {
          submittedCloid = cloid;
        },
        marksSubscriptionCloid: session.marksSubscriptionCloid,
        accountContext: session.accountContext,
      });
      session.size = size;
      session.replacementRefusals = 0;
      session.retryingOrderId = null;
    } catch (error) {
      // Recorded so the next tick, or the failed session, reports what is
      // actually left to chase.
      session.size = size;
      const wouldCross = isPostOnlyWouldCrossError(error);
      if (!wouldCross) {
        // Only refusals that are not a confirmed would-cross rejection count
        // against the cap, so a run of would-cross refusals cannot consume
        // another refusal's three attempts.
        session.replacementRefusals += 1;
        if (!isRetryableChasePlacementError(error)) {
          const [status] = this.#readOrderErrorStatuses(error) ?? [];
          if (
            submittedCloid &&
            !this.#isDefinitiveOrderRejection(error) &&
            !(isStatusObject(status) && typeof status.error === 'string')
          ) {
            // No definitive venue refusal. Stop before retrying or reporting
            // an ending; the client ID is the only safe way to find the child.
            session.unresolvedSubmission = { cloid: submittedCloid, price };
            this.#stopChaseSession(sessionId);
          }
          throw error;
        }
        if (
          session.replacementRefusals >=
          CHASE_ORDER_CONFIG.InitialPlacementAttempts
        ) {
          throw error;
        }
      }
      session.replacementRetryDue = true;
      session.retryingOrderId ??= session.replacingOrderId;
      this.#deps.debugLogger.log('Chase replacement refused, retrying', {
        sessionId,
        error: ensureError(error, 'HyperLiquidProvider.restChaseReplacement')
          .message,
      });
      this.#scheduleChaseTick(sessionId);
      return false;
    } finally {
      // Cleared before the waiters wake, so they see the settled session.
      session.replacingOrderId = null;
      session.pendingReplacement = null;
      settleReplacement?.();
    }
    this.#recordChaseRest(sessionId, session, session.orderId, price);
    this.#deps.debugLogger.log('Chase re-priced', {
      sessionId,
      orderId: session.orderId,
      restingPrice: price,
      size: session.size,
      repricings: session.repricings,
    });

    // A cancel that arrived during the round trip is now waiting on this
    // session; it cancels the order just recorded above. A `disconnect`
    // deregisters the session instead, and deliberately leaves resting
    // orders alone — logged with its ID so it stays traceable.
    if (!this.#chaseSessions.has(sessionId)) {
      this.#deps.debugLogger.log('Chase replacement outlived its session', {
        sessionId,
        orderId: session.orderId,
      });
      return false;
    }
    return session.active;
  }

  /**
   * Record a proved acceptance, from either placement or an exact status lookup.
   *
   * @param sessionId - Stable handle.
   * @param session - Session owning the child.
   * @param orderId - Exchange-assigned child ID.
   * @param price - Submitted limit price.
   */
  #recordChaseRest(
    sessionId: string,
    session: ChaseSession,
    orderId: string,
    price: string,
  ): void {
    session.restingPrice = price;
    if (session.pendingInitialPlacement) {
      // The session's first child just rested. This was a placement, not a
      // repricing, so the repricing count stays at zero and the waiting
      // marker is cleared. First venue acceptance is the placement-success
      // boundary: pushed once as data, so the analytics owner needs no read
      // and no subscription to see it.
      session.pendingInitialPlacement = false;
      session.settledReported = true;
      this.#onWaitingChaseSettled?.({
        handle: sessionId,
        outcome: 'rested',
        restingOrderId: orderId,
        restingPrice: price,
        timestamp: Date.now(),
        providerId: this.protocolId,
      });
    } else {
      session.repricings += 1;
    }
  }

  /**
   * Recover only the submitted client ID, never a similar order on the book.
   * Unknown IDs can be transient; they are not evidence of non-acceptance.
   *
   * @param handle - Stable Chase handle.
   * @param session - Session with a possibly accepted child.
   */
  async #reconcileChaseSubmission(
    handle: string,
    session: ChaseSession,
  ): Promise<void> {
    const submission = session.unresolvedSubmission;
    if (!submission) {
      return;
    }
    const { accountContext } = session;
    await this.#assertAccountContextCurrent(
      accountContext,
      'Chase submission reconciliation',
    );
    const result = await this.#clientService
      .getInfoClient()
      .orderStatus({
        user: accountContext.userAddress,
        oid: submission.cloid,
      })
      .catch(() => undefined);
    await this.#assertAccountContextCurrent(
      accountContext,
      'Chase submission reconciliation',
    );
    if (
      session.unresolvedSubmission !== submission ||
      result?.status !== 'order'
    ) {
      return;
    }
    const { order, status } = result.order;
    if (
      order.cloid?.toLowerCase() !== submission.cloid.toLowerCase() ||
      order.coin !== session.symbol ||
      !hasProperty(HISTORICAL_ORDER_STATUS_BY_SDK_STATUS, status) ||
      !Number.isFinite(parseFloat(order.sz)) ||
      !Number.isSafeInteger(order.oid) ||
      order.oid <= 0
    ) {
      return;
    }
    delete session.unresolvedSubmission;
    if (status === 'rejected' || status.endsWith('Rejected')) {
      session.status = CHASE_ORDER_STATUS.Failed;
      this.#reportWaitingSessionEnded(handle, session);
      return;
    }
    const childId = String(order.oid);
    const remainder = getChaseRemainder(status, order.sz);
    session.orderId = remainder.terminalStatus === null ? childId : null;
    session.status =
      remainder.terminalStatus ?? CHASE_ORDER_STATUS.TerminationPending;
    session.size = remainder.remainingSize ?? '0';
    this.#recordChaseRest(handle, session, childId, submission.price);
  }

  /**
   * Resolve how much of the chase's own order is really sitting on its level.
   *
   * The session tracks what its order was last *placed* for, which overstates
   * the order once it partially fills. Over-subtracting only matters when it
   * would net the level away entirely — while the level still shows more size
   * than the order could possibly hold, the level has external liquidity either
   * way and the stale figure is good enough.
   *
   * So the live size is fetched only in the ambiguous case, which keeps the
   * common tick to a single book read rather than doubling the request rate
   * against the venue for every chase on every interval.
   *
   * @param params - Netting parameters.
   * @param params.symbol - Market being quoted.
   * @param params.isBuy - Side being quoted.
   * @param params.callerOrderId - The asking session's order, if it has one.
   * @param params.ownSide - The side of the book those orders rest on.
   * @returns Our resting size at each numeric price, the asking child's
   * terminal result, or the unavailable sentinel.
   */
  async #resolveOwnRestingSizes(params: {
    symbol: string;
    isBuy: boolean;
    callerOrderId?: string;
    ownSide?: { px: string; sz: string }[];
  }): Promise<
    | Map<number, number>
    | ChaseTerminalResolution
    | typeof CHASE_ORDER_STATUS_UNAVAILABLE
  > {
    const { symbol, isBuy, callerOrderId, ownSide } = params;

    // Every chase this provider is running on this side, the caller included.
    const ourOrders: ChaseRestingOrder[] = [];
    for (const session of this.#chaseSessions.values()) {
      if (
        session.orderId !== null &&
        session.symbol === symbol &&
        session.isBuy === isBuy
      ) {
        ourOrders.push({
          orderId: session.orderId,
          price: parseFloat(session.restingPrice),
          size: session.size,
        });
      }
    }

    if (ourOrders.length === 0) {
      return new Map();
    }

    const recorded = new Map<number, number>();
    for (const order of ourOrders) {
      recorded.set(
        order.price,
        (recorded.get(order.price) ?? 0) + parseFloat(order.size),
      );
    }

    // A level holding more than we possibly could has external size regardless,
    // so the recorded figures cannot change the answer there and are left as
    // they are. Elsewhere the recorded sizes may overstate what is really
    // resting — an order partially fills without the loop seeing it — and only
    // then is a lookup worth a round trip.
    const ambiguous = ourOrders.filter((order) => {
      const level = ownSide?.find(
        (entry) => parseFloat(entry.px) === order.price,
      );
      return !level || parseFloat(level.sz) <= (recorded.get(order.price) ?? 0);
    });

    let callerTerminalResult: ChaseTerminalResolution | null = null;
    let callerStatusUnavailable = false;
    const resolutions = await Promise.allSettled(
      ambiguous.map((order) =>
        this.#readOrderRemainder(order.orderId, CHASE_ORDER_STATUS_RETRY_COUNT),
      ),
    );
    resolutions.forEach((resolution, index) => {
      const order = ambiguous[index];
      if (resolution.status === 'fulfilled') {
        const { remainingSize: live, terminalStatus } = resolution.value;
        const delta =
          (live === null ? 0 : parseFloat(live)) - parseFloat(order.size);
        recorded.set(
          order.price,
          Math.max(0, (recorded.get(order.price) ?? 0) + delta),
        );
        if (terminalStatus !== null && order.orderId === callerOrderId) {
          callerTerminalResult = {
            remainingSize: live,
            status: terminalStatus,
          };
        }
      } else {
        const { reason: error } = resolution;
        if (
          error instanceof ChaseOrderStatusUnavailableError &&
          order.orderId === callerOrderId
        ) {
          callerStatusUnavailable = true;
        } else {
          // A failed lookup must not stop the chase. Keeping the recorded size
          // can only over-subtract, which quotes a level deeper rather than
          // leaving the order stranded at a stale price.
          this.#deps.debugLogger.log('Chase own-size lookup failed', {
            orderId: order.orderId,
            error: ensureError(error, 'HyperLiquidProvider.chaseOwnSize')
              .message,
          });
        }
      }
    });

    if (callerStatusUnavailable) {
      return CHASE_ORDER_STATUS_UNAVAILABLE;
    }
    return callerTerminalResult ?? recorded;
  }

  /**
   * Read what a chase's just-cancelled order left unfilled.
   *
   * A chase re-prices by cancelling and re-placing, and the order it cancels
   * may have partially filled first; re-placing the session's original size
   * would execute more than the caller asked for.
   *
   * Read *after* the cancel on purpose. The order's status endpoint answers for
   * an order that is no longer on the book, and once the cancel has landed no
   * further fills can reach it — so the unfilled size it reports is final.
   * Sampling the open-order book beforehand would instead leave a one-round-trip
   * window in which a fill lands and is then re-placed on top.
   *
   * @param orderId - Exchange ID of the order that was just cancelled.
   * @param unknownStatusRetries - Remaining retries for a transient unknown ID.
   * @returns The unfilled size and exact terminal status, when present.
   */
  async #readOrderRemainder(
    orderId: string,
    unknownStatusRetries = 0,
  ): Promise<ChaseOrderRemainder> {
    const userAddress = await this.#walletService.getUserAddressWithDefault();
    const status = await this.#clientService.getInfoClient().orderStatus({
      user: userAddress,
      oid: parseInt(orderId, 10),
    });

    if (status.status !== 'order') {
      // unknownOid can be transient while the order-status index catches up.
      // Treating it as a fill would drop the only handle to a live order.
      if (unknownStatusRetries > 0) {
        await new Promise((resolve) =>
          setTimeout(resolve, CHASE_ORDER_STATUS_RETRY_DELAY_MS),
        );
        return await this.#readOrderRemainder(
          orderId,
          unknownStatusRetries - 1,
        );
      }
      throw new ChaseOrderStatusUnavailableError();
    }

    return getChaseRemainder(status.order.status, status.order.order.sz);
  }

  /**
   * Cancel the order a chase session currently has resting.
   *
   * @param session - The session whose child to cancel.
   * @param placingClient - Client to cancel through. Omitted by every cancel on
   * a live provider, which wants the current one; an abandoned placement passes
   * the client it signed with, the only one still able to reach its order.
   * That path separately validates the captured rollback account because the
   * client's wallet adapter resolves the selected account for every signature.
   * @returns Whether the order was cancelled, was already gone, or still rests.
   */
  async #cancelChaseChild(
    session: ChaseSession,
    placingClient?: ExchangeClient,
  ): Promise<CancelChildOutcome> {
    if (!session.orderId) {
      return CancelChildOutcome.Gone;
    }

    // Looked up only once there is something to cancel, so a session with
    // nothing resting still answers on a provider whose client is already gone.
    if (placingClient) {
      await this.#assertRollbackAccountWritable(session.accountContext);
    } else {
      await this.#assertAccountSupported(session.accountContext);
    }
    const exchangeClient =
      placingClient ??
      this.#getAccountGuardedExchangeClient(
        session.accountContext,
        'Chase cancellation dispatch',
      );
    let result;
    try {
      result = await exchangeClient.cancel({
        cancels: [{ a: session.assetId, o: parseInt(session.orderId, 10) }],
      });
    } catch (error) {
      this.#recordUnsupportedAccountFromError(error, session.accountContext);
      if (
        normalizeHyperLiquidError(error).errorCode ===
        PERPS_ERROR_CODES.ORDER_NO_LONGER_OPEN
      ) {
        return CancelChildOutcome.Gone;
      }
      throw error;
    }

    const status: unknown = result.response?.data?.statuses?.[0];
    if (isStatusObject(status) && typeof status.error === 'string') {
      this.#recordUnsupportedAccountFromError(
        createStatusError(status.error, result),
        session.accountContext,
      );
    }
    const signerFailure = await this.#classifyStatusSignerFailure(
      [status],
      result,
    );
    if (signerFailure) {
      throw signerFailure;
    }
    return classifyCancelStatus(status);
  }

  /**
   * Take back the order of a chase that was abandoned before it registered.
   *
   * Best-effort by construction: the provider is already being torn down, so a
   * cancel that fails outright is reported rather than retried or thrown. The
   * caller reports the placement as a failure either way — the outcome only
   * decides whether an exchange id is worth handing back with it.
   *
   * @param session - The unregistered session holding the resting order.
   * @param placingClient - The client the order was signed with. The service's
   * own reference is already cleared by the time this runs, so asking it for a
   * client here would fail before a cancel was ever sent.
   * @returns Whether the order was cancelled, was already gone, or still rests.
   */
  async #retractOrphanedChaseOrder(
    session: ChaseSession,
    placingClient: ExchangeClient,
  ): Promise<CancelChildOutcome> {
    try {
      const outcome = await this.#cancelChaseChild(session, placingClient);
      this.#deps.debugLogger.log('Retracted abandoned chase order', {
        orderId: session.orderId,
        outcome,
      });
      return outcome;
    } catch (error) {
      // A rejected agent is dropped and reported; the order stays resting.
      await this.#evictRejectedAgent(error);
      this.#deps.debugLogger.log('Could not retract abandoned chase order', {
        orderId: session.orderId,
        error: ensureError(error, 'HyperLiquidProvider.startChaseSession')
          .message,
      });
      return CancelChildOutcome.Refused;
    }
  }

  /**
   * Stop a chase session's re-pricing loop.
   *
   * @param sessionId - Session to stop.
   */
  #stopChaseSession(sessionId: string): void {
    const session = this.#chaseSessions.get(sessionId);
    if (!session) {
      return;
    }

    const wasActive = session.active;
    session.active = false;
    if (wasActive) {
      session.status = CHASE_ORDER_STATUS.TerminationPending;
    }
    this.#reportWaitingSessionEnded(sessionId, session);
    if (session.timer) {
      clearTimeout(session.timer);
      session.timer = null;
    }
    this.#notifyChaseChange();
  }

  /**
   * Settle the first-rest watch of a session that stopped without ever
   * resting, pushing that outcome once. Every path that stops a session
   * calls this; it reports only one that was waiting and owns no child, so
   * the watch of any other session stays untouched.
   *
   * A stop can arrive while the session's first submission is in flight — a
   * cancel or a disconnect during the waiting tick. The venue's answer to
   * that submission decides the outcome, so the push waits for it to
   * settle: an accepted attempt is reported by the first-rest path instead,
   * and only a refused one ends the watch here.
   *
   * @param sessionId - Session that stopped.
   * @param session - The session itself.
   */
  #reportWaitingSessionEnded(sessionId: string, session: ChaseSession): void {
    if (
      session.unresolvedSubmission !== undefined ||
      session.settledReported ||
      !session.pendingInitialPlacement ||
      session.orderId !== null
    ) {
      return;
    }
    if (session.pendingReplacement) {
      // Re-evaluated after the in-flight submission settles: if it rested,
      // the first-rest path reports the watch; if it was refused, the
      // session owns nothing and the ended outcome fires below.
      session.pendingReplacement
        .then(() => {
          if (session.active) {
            // A tick re-admitted the session; its own paths report.
            return;
          }
          this.#reportWaitingSessionEnded(sessionId, session);
        })
        .catch(() => undefined);
      return;
    }
    session.settledReported = true;
    this.#onWaitingChaseSettled?.({
      handle: sessionId,
      outcome: 'ended',
      timestamp: Date.now(),
      providerId: this.protocolId,
    });
  }

  /**
   * Stop a chase at its configured adverse-distance boundary: mark it stopped,
   * log it and report the boundary through the callback.
   *
   * A session with a surviving child keeps the `max_distance_reached` status
   * itself — the child really is resting as an ordinary limit order, and the
   * event names its price. One with nothing resting takes `canceled` with the
   * reason in `stopReason`, and its event carries no resting price: the
   * boundary quote it never used stays in the log under its own name.
   *
   * @param options - Stop inputs.
   * @param options.sessionId - Session being stopped.
   * @param options.session - The session itself.
   * @param options.maxDistanceBps - The configured boundary, already narrowed
   * by the caller.
   * @param options.boundaryPrice - The clamped quote the next attempt would
   * have rested at.
   */
  #stopChaseAtMaxDistance(options: {
    sessionId: string;
    session: ChaseSession;
    maxDistanceBps: number;
    boundaryPrice: string;
  }): void {
    const { sessionId, session, maxDistanceBps, boundaryPrice } = options;
    const restingOrderId = session.orderId;
    const restingPrice =
      restingOrderId === null ? undefined : session.restingPrice;
    session.active = false;
    if (restingOrderId === null) {
      session.status = CHASE_ORDER_STATUS.Canceled;
      session.stopReason = CHASE_ORDER_STATUS.MaxDistanceReached;
      this.#reportWaitingSessionEnded(sessionId, session);
    } else {
      session.status = CHASE_ORDER_STATUS.MaxDistanceReached;
    }
    this.#deps.debugLogger.log('Chase max distance reached', {
      sessionId,
      restingOrderId,
      ...(restingPrice === undefined ? { boundaryPrice } : { restingPrice }),
      maxDistanceBps,
    });
    this.#onChaseOrderMaxDistanceReached?.({
      handle: sessionId,
      symbol: session.symbol,
      side: session.isBuy ? 'buy' : 'sell',
      restingOrderId,
      ...(restingPrice === undefined ? {} : { restingPrice }),
      maxDistanceBps,
      timestamp: Date.now(),
      providerId: this.protocolId,
    });
  }

  /** Tell the change subscribers that a chase session may have changed. */
  #notifyChaseChange(): void {
    for (const listener of [...this.#chaseChangeListeners]) {
      listener();
    }
  }

  /**
   * Call back when a chase may have changed: on a placement, a re-price, a stop
   * or an ending of this provider's own sessions, and when the venue's fill and
   * order streams show a change of a session's resting child. Nothing is read
   * on a timer.
   *
   * @param params - Subscription parameters.
   * @param params.callback - Called on each change.
   * @returns A cleanup function.
   */
  subscribeToChaseOrderChanges({
    callback,
  }: SubscribeChaseOrderChangesParams): () => void {
    const listener = (): void => callback();
    const resetFollowUps = (session: ChaseSession): void => {
      delete session.followUps;
      delete session.nextFollowUpAt;
    };
    // A new reader may settle what the last one could not.
    this.#chaseSessions.forEach(resetFollowUps);
    const markChanged = (isChanged: (orderId: string) => boolean): void => {
      let changed = false;
      for (const session of this.#chaseSessions.values()) {
        const childId = session.orderId ?? session.unresolvedOrderId;
        if (childId !== undefined && isChanged(childId)) {
          session.isRemainderStale = true;
          resetFollowUps(session);
          changed = true;
        }
      }
      if (changed) {
        // The venue answered again: what it left open may be settled anew.
        this.#chaseFollowUps = 0;
        callback();
      }
    };
    this.#chaseChangeListeners.add(listener);
    const stops: (() => void)[] = [
      (): void => {
        this.#chaseChangeListeners.delete(listener);
        if (this.#chaseChangeListeners.size === 0) {
          this.#scheduleChaseFollowUp(false);
        }
      },
    ];
    let resting = new Set<string>();
    const open = (subscribe: () => () => void): void => {
      try {
        stops.push(subscribe());
      } catch (error) {
        // The sessions' own changes are still reported.
        this.#deps.debugLogger.log('Chase child stream unavailable', {
          error: ensureError(
            error,
            'HyperLiquidProvider.subscribeToChaseOrderChanges',
          ).message,
        });
      }
    };
    open(() =>
      this.#subscriptionService.subscribeToOrderFills({
        callback: (fills, isSnapshot) => {
          const filled = new Set(fills.map((fill) => fill.orderId));
          // A snapshot follows a reconnect: a child it lists may have filled
          // while the stream was down.
          markChanged((orderId) => isSnapshot === true || filled.has(orderId));
        },
      }),
    );
    open(() =>
      this.#subscriptionService.subscribeToOrders({
        callback: (orders) => {
          const previous = resting;
          resting = new Set(orders.map((order) => order.orderId));
          // A child that stopped resting was filled or cancelled elsewhere.
          markChanged(
            (orderId) => previous.has(orderId) && !resting.has(orderId),
          );
        },
      }),
    );
    return () => stops.forEach((stop) => stop());
  }

  /**
   * Rebalance one Chase session at most once at a time. Failed cleanup keeps
   * the transfer context so a later lifecycle read or cancel can retry it.
   *
   * @param session - Chase session whose manual HIP-3 transfer is complete.
   * @returns Whether no collateral cleanup remains for the session.
   */
  async #rebalanceChaseSession(session: ChaseSession): Promise<boolean> {
    const { hip3Transfer } = session;
    if (!hip3Transfer) {
      return true;
    }
    if (
      session.orderId !== null ||
      session.replacingOrderId !== null ||
      session.pendingReplacement !== null ||
      session.unresolvedSubmission !== undefined
    ) {
      return false;
    }

    let rebalancePromise = session.hip3RebalancePromise;
    if (!rebalancePromise) {
      rebalancePromise = this.#handleHip3PostOrderRebalance(hip3Transfer);
      session.hip3RebalancePromise = rebalancePromise;
    }

    try {
      const success = await rebalancePromise;
      if (success && session.hip3Transfer === hip3Transfer) {
        delete session.hip3Transfer;
      }
      return success;
    } finally {
      if (session.hip3RebalancePromise === rebalancePromise) {
        delete session.hip3RebalancePromise;
      }
    }
  }

  /**
   * Adapt one venue TWAP history record and its slice fills to the shared
   * controller contract. The venue's executed totals lag its slice fills
   * while a TWAP runs, so the totals are raised from the fills.
   *
   * @param params - Venue history, fills, and read time.
   * @returns A TWAP lifecycle record, or null when the venue supplied no ID.
   */
  #adaptTwapOrder(params: AdaptTwapOrderParams): TwapOrder | null {
    const { historyEntry, now } = params;
    if (!isReadableTwapHistoryEntry(historyEntry)) {
      return null;
    }
    const { state, twapId } = historyEntry;

    const totalSize = new BigNumber(state.sz);
    const executedSize = new BigNumber(state.executedSz);
    const executedNotional = new BigNumber(state.executedNtl);
    const {
      executedSize: boundedExecutedSize,
      remainingSize,
      fillProgressBps,
    } = boundTwapExecution(totalSize, executedSize);
    const status = resolveTwapOrderStatus(
      historyEntry,
      boundedExecutedSize,
      totalSize,
    );
    const fills = params.sliceFills
      .map(adaptTwapOrderFill)
      .sort((left, right) => left.timestamp - right.timestamp);
    const startedAt = state.timestamp;
    const historyUpdatedAt = normalizeTwapHistoryTimestamp(historyEntry.time);
    const lastUpdated = Math.max(
      startedAt,
      historyUpdatedAt,
      ...fills.map((fill) => fill.timestamp),
    );
    const durationMilliseconds = state.minutes * MILLISECONDS_PER_MINUTE;
    const elapsedTimeMilliseconds = Math.min(
      durationMilliseconds,
      Math.max(
        0,
        (status === PerpsTwapLifecycleStatus.Active ? now : lastUpdated) -
          startedAt,
      ),
    );
    const timeProgressBps =
      durationMilliseconds > 0
        ? Math.floor(
            (elapsedTimeMilliseconds / durationMilliseconds) *
              BASIS_POINTS_DIVISOR,
          )
        : 0;

    return reconcileTwapExecution({
      orderId: twapId.toString(),
      symbol: state.coin,
      side: state.side === 'B' ? 'buy' : 'sell',
      size: state.sz,
      executedSize: boundedExecutedSize.toString(),
      remainingSize: remainingSize.toFixed(),
      executedNotional: state.executedNtl,
      ...(executedSize.isGreaterThan(0) && {
        averagePrice: executedNotional.dividedBy(executedSize).toFixed(),
      }),
      fillProgressBps,
      timeProgressBps,
      elapsedTimeMilliseconds,
      durationMinutes: state.minutes,
      randomize: state.randomize,
      reduceOnly: state.reduceOnly,
      status,
      startedAt,
      lastUpdated,
      ...(historyEntry.status.status ===
        HyperLiquidTwapLifecycleStatus.Failed && {
        error: historyEntry.status.description,
      }),
      fills,
    });
  }

  /**
   * Rebalance one tracked TWAP at most once at a time. A failed transfer keeps
   * the tracking entry so the next lifecycle read or cancel can retry it.
   *
   * @param trackingKey - Account-scoped TWAP tracking key.
   * @returns Whether no cleanup remains for the entry.
   */
  async #rebalanceTrackedTwapOrder(trackingKey: string): Promise<boolean> {
    const trackedOrder = this.#trackedTwapOrders.get(trackingKey);
    if (!trackedOrder) {
      return true;
    }
    if (!trackedOrder.hip3Transfer) {
      if (this.#trackedTwapOrders.get(trackingKey) === trackedOrder) {
        this.#trackedTwapOrders.delete(trackingKey);
      }
      return true;
    }

    let { rebalancePromise } = trackedOrder;
    if (!rebalancePromise) {
      const { hip3Transfer } = trackedOrder;
      rebalancePromise = this.#handleHip3PostOrderRebalance({
        ...hip3Transfer,
        accountContext: {
          ...hip3Transfer.accountContext,
          // TWAP tracking deliberately survives reconnects. Keep its stable
          // account/network scope, but bind the cleanup write to this lifecycle.
          lifecycleGeneration: this.#lifecycleGeneration,
        },
      });
      trackedOrder.rebalancePromise = rebalancePromise;
    }

    try {
      const success = await rebalancePromise;
      if (
        success &&
        this.#trackedTwapOrders.get(trackingKey) === trackedOrder
      ) {
        this.#trackedTwapOrders.delete(trackingKey);
      }
      return success;
    } finally {
      if (
        this.#trackedTwapOrders.get(trackingKey) === trackedOrder &&
        trackedOrder.rebalancePromise === rebalancePromise
      ) {
        delete trackedOrder.rebalancePromise;
      }
    }
  }

  /**
   * Return manually moved HIP-3 collateral after a TWAP reaches a terminal
   * venue state. The scoped registry survives reconnects so an active schedule
   * cannot lose its eventual cleanup path.
   *
   * @param orders - Current and historical TWAP lifecycle records.
   * @param scope - Current account and network identity.
   */
  async #rebalanceTerminalHip3Twaps(
    orders: TwapOrder[],
    scope: TwapAccountScope,
  ): Promise<void> {
    for (const order of orders) {
      if (order.status === PerpsTwapLifecycleStatus.Active) {
        continue;
      }

      const trackingKey = getTwapOrderScopeKey({
        ...scope,
        orderId: order.orderId,
      });
      const trackedOrder = this.#trackedTwapOrders.get(trackingKey);
      if (trackedOrder?.symbol !== order.symbol) {
        continue;
      }

      await this.#rebalanceTrackedTwapOrder(trackingKey);
    }
  }

  /**
   * Read native TWAP schedules and their slice fills from the venue.
   *
   * @returns Current and terminal TWAP lifecycle records, newest first.
   */
  async getTwapOrders(): Promise<TwapOrder[]> {
    await this.#ensureClientsInitialized();
    this.#clientService.ensureInitialized();

    const lifecycleGeneration = this.#lifecycleGeneration;
    const infoClient = this.#clientService.getInfoClient();
    const userAddress = await this.#walletService.getUserAddressWithDefault();
    const [history, sliceFills] = await Promise.all([
      infoClient.twapHistory({ user: userAddress }),
      infoClient.userTwapSliceFills({ user: userAddress }),
    ]);
    this.#assertProviderLifecycleCurrent(
      lifecycleGeneration,
      'TWAP lifecycle read',
    );

    const fillsByTwapId = new Map<number, HyperLiquidTwapSliceFillEntry[]>();
    for (const sliceFill of sliceFills) {
      const existing = fillsByTwapId.get(sliceFill.twapId) ?? [];
      existing.push(sliceFill);
      fillsByTwapId.set(sliceFill.twapId, existing);
    }

    const now = Date.now();
    const ordersById = new Map<string, TwapOrder>();
    for (const historyEntry of history) {
      const order = this.#adaptTwapOrder({
        historyEntry,
        sliceFills:
          historyEntry.twapId === undefined
            ? []
            : (fillsByTwapId.get(historyEntry.twapId) ?? []),
        now,
      });
      if (!order) {
        continue;
      }

      const existing = ordersById.get(order.orderId);
      if (!existing || supersedesTwapOrder(order, existing)) {
        ordersById.set(order.orderId, order);
      }
    }

    const orders = [...ordersById.values()].sort(
      (left, right) => right.startedAt - left.startedAt,
    );
    const network = this.#clientService.isTestnetMode() ? 'testnet' : 'mainnet';
    await this.#rebalanceTerminalHip3Twaps(orders, {
      network,
      userAddress,
    });
    return orders;
  }

  /** @returns Local batch-cancel targets without refreshing venue status. */
  async getChaseOrdersForBatchCancel(): Promise<
    Pick<ChaseOrder, 'handle' | 'symbol' | 'restingOrderId'>[]
  > {
    if (this.#chaseSessions.size === 0) {
      return [];
    }
    const sessions = await this.#getScopedChaseSessions();
    return sessions
      .filter(
        ([, session]) =>
          session.active ||
          session.unresolvedSubmission !== undefined ||
          session.orderId !== null,
      )
      .map(([handle, session]) => ({
        handle,
        symbol: session.symbol,
        restingOrderId: session.orderId,
      }));
  }

  /** @returns Sessions belonging to the currently selected account and network. */
  async #getScopedChaseSessions(): Promise<[string, ChaseSession][]> {
    const currentAddress = await this.#walletService
      .getUserAddressWithDefault()
      .then((address) => address.toLowerCase())
      .catch((error: unknown) => {
        if (
          ensureError(error, 'HyperLiquidProvider.getChaseOrders').message ===
          PERPS_ERROR_CODES.NO_ACCOUNT_SELECTED
        ) {
          return '';
        }
        throw error;
      });
    const currentNetwork = this.#clientService.isTestnetMode()
      ? 'testnet'
      : 'mainnet';
    return [...this.#chaseSessions.entries()].filter(
      ([, session]) =>
        session.accountContext.userAddress.toLowerCase() === currentAddress &&
        session.accountContext.network === currentNetwork,
    );
  }

  /**
   * Return stable client-facing snapshots for the Chase sessions this provider
   * instance retains for the current account and network. Sessions placed by
   * another account or on another network stay retained but are not listed. A
   * read may refresh the current child order's remaining size from the venue,
   * throttled to the Chase interval. With no account selected the list is
   * empty; any other failure to read the account rejects, so an unknown
   * account is never reported as having no Chases.
   *
   * @returns Current Chase session snapshots.
   */
  async getChaseOrders(): Promise<ChaseOrder[]> {
    const sessions = await this.#getScopedChaseSessions();
    const snapshots = await Promise.all(
      sessions.map(async ([handle, session]) => {
        const now = Date.now();
        let snapshotRemainingSize = session.size;
        // Changes of any chase bring a subscriber here, so what an earlier read
        // left unsettled is tried again on its own bounded schedule.
        const followUps = session.followUps ?? 0;
        const isFollowUpDue =
          this.#chaseChangeListeners.size === 0 ||
          (followUps <= STREAM_RETRY_CONFIG.MaxAttempts &&
            now >= (session.nextFollowUpAt ?? 0));
        if (
          session.orderId !== null &&
          session.pendingReplacement === null &&
          // A change subscriber hears the child's own pushes; a caller without
          // one is refreshed at the Chase interval.
          (this.#chaseChangeListeners.size > 0
            ? (session.isRemainderStale && isFollowUpDue) ||
              session.refreshedOrderId !== session.orderId
            : now - session.lastSnapshotSizeRefreshAt >= session.intervalMs)
        ) {
          session.lastSnapshotSizeRefreshAt = now;
          session.isRemainderStale = false;
          session.refreshedOrderId = session.orderId;
          const snapshotOrderId = session.orderId;
          try {
            const liveRemainder = await this.#readOrderRemainder(
              snapshotOrderId,
              CHASE_ORDER_STATUS_RETRY_COUNT,
            );
            if (
              session.orderId === snapshotOrderId &&
              session.pendingReplacement === null
            ) {
              if (liveRemainder.terminalStatus === null) {
                if (liveRemainder.remainingSize !== null) {
                  session.size = liveRemainder.remainingSize;
                  snapshotRemainingSize = liveRemainder.remainingSize;
                }
              } else {
                session.orderId = null;
                session.size = liveRemainder.remainingSize ?? '0';
                session.active = false;
                if (session.timer) {
                  clearTimeout(session.timer);
                  session.timer = null;
                }
                session.status = liveRemainder.terminalStatus;
                snapshotRemainingSize = session.size;
                this.#reportWaitingSessionEnded(handle, session);
              }
            }
          } catch (error) {
            session.isRemainderStale = true;
            this.#deps.debugLogger.log('Chase snapshot size refresh failed', {
              orderId: snapshotOrderId,
              error: ensureError(error, 'HyperLiquidProvider.getChaseOrders')
                .message,
            });
          }
        }

        if (session.unresolvedSubmission && isFollowUpDue) {
          await this.#reconcileChaseSubmission(handle, session);
          snapshotRemainingSize = session.size;
        }
        if (session.unresolvedOrderId !== undefined && isFollowUpDue) {
          const remainder = await this.#readOrderRemainder(
            session.unresolvedOrderId,
          ).catch(() => undefined);
          if (remainder?.terminalStatus) {
            session.status = remainder.terminalStatus;
            session.size = remainder.remainingSize ?? '0';
            snapshotRemainingSize = session.size;
            delete session.unresolvedOrderId;
          }
        }

        if (!session.active && session.hip3Transfer && isFollowUpDue) {
          const rebalanced = await this.#rebalanceChaseSession(session);
          if (rebalanced && session.removeAfterRebalance) {
            this.#chaseSessions.delete(handle);
          }
        }

        if (!this.#isChaseUnsettled(session)) {
          delete session.followUps;
          delete session.nextFollowUpAt;
        } else if (isFollowUpDue && this.#chaseChangeListeners.size > 0) {
          session.followUps = followUps + 1;
          session.nextFollowUpAt =
            Date.now() + getChaseFollowUpDelay(followUps);
        }

        return this.#chaseSnapshot(handle, session, snapshotRemainingSize);
      }),
    );
    this.#scheduleChaseFollowUp(
      sessions.some(
        ([, session]) =>
          this.#isChaseUnsettled(session) &&
          (session.followUps ?? 0) <= STREAM_RETRY_CONFIG.MaxAttempts,
      ),
    );
    return snapshots;
  }

  /**
   * Whether the last read left something of a chase to settle.
   *
   * @param session - The chase session.
   * @returns True when a later read may still settle something.
   */
  #isChaseUnsettled(session: ChaseSession): boolean {
    return (
      (session.isRemainderStale === true && session.orderId !== null) ||
      session.unresolvedOrderId !== undefined ||
      session.unresolvedSubmission !== undefined ||
      (!session.active && session.hip3Transfer !== undefined)
    );
  }

  /**
   * Report another chase change later, a bounded number of times, while a read
   * left something the venue may still answer: a child whose status could not
   * be read, or collateral that could not be returned.
   *
   * @param isUnsettled - Whether the last read left something to settle.
   */
  #scheduleChaseFollowUp(isUnsettled: boolean): void {
    if (!isUnsettled) {
      this.#chaseFollowUps = 0;
      clearTimeout(this.#chaseFollowUpTimer);
      this.#chaseFollowUpTimer = undefined;
      return;
    }
    if (
      this.#chaseChangeListeners.size === 0 ||
      this.#chaseFollowUpTimer !== undefined ||
      this.#chaseFollowUps >= STREAM_RETRY_CONFIG.MaxAttempts
    ) {
      return;
    }
    const delay = getChaseFollowUpDelay(this.#chaseFollowUps);
    this.#chaseFollowUps += 1;
    this.#chaseFollowUpTimer = setTimeout(() => {
      this.#chaseFollowUpTimer = undefined;
      this.#notifyChaseChange();
    }, delay);
  }

  /**
   * Build the client-facing snapshot of one chase session.
   *
   * @param handle - The session's chase handle.
   * @param session - The session.
   * @param remainingSize - Unfilled size to report.
   * @returns The chase snapshot.
   */
  #chaseSnapshot(
    handle: string,
    session: ChaseSession,
    remainingSize: string = session.size,
  ): ChaseOrder {
    // A chase that has never rested owns no price at all — not the one a
    // refused attempt used, nor the next attempt may use. One that rested
    // and has since been cancelled or filled keeps its last chased price.
    const distanceChasedBps = session.pendingInitialPlacement
      ? undefined
      : measuredDistanceBps(session);
    return {
      handle,
      symbol: session.symbol,
      side: session.isBuy ? 'buy' : 'sell',
      originalSize: session.originalSize,
      remainingSize,
      arrivalPrice: session.arrivalPrice,
      ...(!session.pendingInitialPlacement && {
        restingPrice: session.restingPrice,
      }),
      ...(distanceChasedBps !== undefined && { distanceChasedBps }),
      restingOrderId: session.orderId,
      ...(session.maxDistanceBps === undefined
        ? {}
        : { maxDistanceBps: session.maxDistanceBps }),
      repricings: session.repricings,
      startedAt: session.startedAt,
      status: session.status,
      ...(session.stopReason ? { stopReason: session.stopReason } : {}),
    };
  }

  /**
   * Stop all active Chase loops while deliberately leaving their current
   * post-only children resting. Used when a client moves to the background.
   *
   * @returns Snapshots after every in-flight replacement has settled.
   */
  async suspendChaseOrders(): Promise<ChaseOrder[]> {
    this.#chasePlacementBlockers += 1;
    try {
      await Promise.all([...this.#chasePlacementWaiters]);
      // Clear timers without deactivating sessions, then let any tick already
      // admitted to the shared queue finish its cancel/replace. Stopping first
      // can strand a session between children: the old order is cancelled, the
      // tick observes `active === false`, and suspension reports a resting
      // Chase that no longer owns an exchange order.
      this.#pauseChaseTicksForPlacement();
      await this.#chaseTickQueue;

      for (const [sessionId, session] of this.#chaseSessions.entries()) {
        if (!session.active) {
          continue;
        }
        this.#stopChaseSession(sessionId);
        // Backgrounding is what actually happened, including for a session
        // waiting to retry a confirmed would-cross refusal: it owns no child,
        // so its status must not read as one resting as a limit order.
        if (session.orderId === null) {
          session.status = CHASE_ORDER_STATUS.Canceled;
          session.stopReason = CHASE_ORDER_STATUS.Backgrounded;
        } else {
          session.status = CHASE_ORDER_STATUS.Backgrounded;
        }
      }
      return await this.getChaseOrders();
    } finally {
      this.#chasePlacementBlockers -= 1;
    }
  }

  /**
   * Cancel a strategy placement by its handle.
   *
   * @param params - Cancellation parameters.
   * @returns A promise that resolves to the result.
   */
  async #cancelStrategyOrder(
    params: CancelOrderParams,
  ): Promise<CancelOrderResult> {
    try {
      this.#deps.debugLogger.log('Canceling strategy order:', params);

      if (params.orderType === 'twap') {
        return await this.#cancelTwapOrder(params);
      }
      if (params.orderType === 'scale') {
        return await this.#cancelScaleOrder(params);
      }
      return await this.#cancelChaseOrder(params);
    } catch (error) {
      const mappedError = await this.#reportWriteError(
        error,
        'cancelOrder',
        {
          orderId: params.orderId,
          coin: params.symbol,
          orderType: params.orderType,
        },
        {
          operation: PERPS_ERROR_OPERATION.OrderManagement,
          action: PERPS_ERROR_ACTION.CancelOrder,
        },
      );
      return createErrorResult(mappedError, {
        success: false,
        orderId: params.orderId,
      });
    }
  }

  /**
   * Cancel a running TWAP through the venue's TWAP cancel action.
   *
   * A TWAP never rested on the book, so the ordinary `cancel` action has no
   * order ID to match and would reject it.
   *
   * @param params - Cancellation parameters, with `orderId` carrying the TWAP ID.
   * @returns A promise that resolves to the result.
   */
  async #cancelTwapOrder(
    params: CancelOrderParams,
  ): Promise<CancelOrderResult> {
    await this.#ensureReady();

    const coinValidation = validateCoinExists(
      params.symbol,
      this.#symbolToAssetId,
    );
    if (!coinValidation.isValid) {
      throw new Error(coinValidation.error);
    }

    const twapId = Number(params.orderId);
    if (!/^\d+$/u.test(params.orderId) || !Number.isSafeInteger(twapId)) {
      throw new Error(PERPS_ERROR_CODES.ORDER_STRATEGY_HANDLE_UNKNOWN);
    }

    const { accountContext } = await this.#ensureReadyForTrading({
      requiresBuilderFee: false,
    });

    const { network, userAddress } = accountContext;
    const trackingKey = getTwapOrderScopeKey({
      network,
      userAddress,
      orderId: params.orderId,
    });
    const trackedOrder = this.#trackedTwapOrders.get(trackingKey);
    let ownershipAuthenticated = trackedOrder !== undefined;
    if (trackedOrder) {
      if (trackedOrder.symbol !== params.symbol) {
        throw new Error(PERPS_ERROR_CODES.ORDER_STRATEGY_HANDLE_UNKNOWN);
      }
    } else {
      let venueOrders: TwapOrder[] | null = null;
      try {
        venueOrders = await this.getTwapOrders();
      } catch (error) {
        // History is an ownership check, not the cancellation transport. A
        // transient read failure must not make a live TWAP impossible to stop.
        this.#deps.debugLogger.log(
          'TWAP history unavailable before cancellation',
          {
            orderId: params.orderId,
            error: ensureError(
              error,
              'HyperLiquidProvider.cancelTwapOrderHistory',
            ).message,
          },
        );
      }
      const venueOrder = venueOrders?.find(
        (order) => order.orderId === params.orderId,
      );
      if (venueOrders !== null && venueOrder?.symbol !== params.symbol) {
        throw new Error(PERPS_ERROR_CODES.ORDER_STRATEGY_HANDLE_UNKNOWN);
      }
      ownershipAuthenticated = venueOrder !== undefined;
    }

    const assetId = await this.#getAssetIdWithRepair({
      symbol: params.symbol,
      dexName: parseAssetName(params.symbol).dex,
    });

    await this.#assertNoKnownUnsupportedAccount(
      accountContext,
      'TWAP cancellation',
    );
    let result: Awaited<ReturnType<ExchangeClient['twapCancel']>>;
    try {
      result = await this.#getAccountGuardedExchangeClient(
        accountContext,
        'TWAP cancellation dispatch',
      ).twapCancel({
        a: assetId,
        t: twapId,
      });
    } catch (error) {
      this.#recordUnsupportedAccountFromError(error, accountContext);
      throw error;
    }

    const status = result.response?.data?.status;
    const cancelOutcome = classifyCancelStatus(status);
    if (cancelOutcome === CancelChildOutcome.Gone && !ownershipAuthenticated) {
      throw new Error(PERPS_ERROR_CODES.ORDER_STRATEGY_HANDLE_UNKNOWN);
    }
    if (cancelOutcome !== CancelChildOutcome.Refused) {
      await this.#rebalanceTrackedTwapOrder(trackingKey);
      return { success: true, orderId: params.orderId };
    }

    const rawError =
      isStatusObject(status) && typeof status.error === 'string'
        ? status.error
        : 'TWAP cancellation failed';
    return createErrorResult(
      await this.#mapStatusError(rawError, result, accountContext),
      {
        success: false,
        orderId: params.orderId,
      },
    );
  }

  /**
   * Cancel every child of a scale ladder in one batch.
   *
   * @param params - Cancellation parameters, with `orderId` carrying the group handle.
   * @returns A promise that resolves to the result.
   */
  async #cancelScaleOrder(
    params: CancelOrderParams,
  ): Promise<CancelOrderResult> {
    const group = this.#scaleOrderGroups.get(params.orderId);
    if (!group) {
      throw new Error(PERPS_ERROR_CODES.ORDER_STRATEGY_HANDLE_UNKNOWN);
    }

    const { accountContext } = await this.#ensureReadyForTrading({
      requiresBuilderFee: false,
    });

    const assetId = await this.#getAssetIdWithRepair({
      symbol: group.symbol,
      dexName: parseAssetName(group.symbol).dex,
    });
    const exchangeClient = this.#getAccountGuardedExchangeClient(
      accountContext,
      'Scale cancellation dispatch',
    );
    const cancelRequests = group.orderIds.map((orderId) => ({
      a: assetId,
      o: Number(orderId),
    }));
    const cancelByCloidRequests = group.clientOrderIds.map((clientOrderId) => ({
      asset: assetId,
      cloid: clientOrderId,
    }));
    await this.#assertNoKnownUnsupportedAccount(
      accountContext,
      'Scale cancellation',
    );
    const [orderCancellation, cloidCancellation] = await Promise.all([
      this.#cancelOrderRequestBatch(exchangeClient, cancelRequests, (error) => {
        this.#recordUnsupportedAccountFromError(error, accountContext);
      }),
      this.#cancelOrderCloidRequestBatch(
        exchangeClient,
        cancelByCloidRequests,
        (error) => {
          this.#recordUnsupportedAccountFromError(error, accountContext);
        },
      ),
    ]);
    const remaining = orderCancellation.remainingOrderIds.map(String);
    const { remainingClientOrderIds } = cloidCancellation;

    /*
     * A rung that filled or was cancelled individually comes back as a
     * rejection, but nothing of it is resting. The shared cancellation helper
     * distinguishes that result from a refusal while retaining every child
     * after a malformed or non-ok batch response.
     */
    if (remaining.length === 0 && remainingClientOrderIds.length === 0) {
      this.#cancelledScaleOrderGroups.add(params.orderId);
      this.#scaleOrderGroups.delete(params.orderId);
      return { success: true, orderId: params.orderId };
    }

    // A rung the exchange refused to cancel may still be resting. Keeping the
    // handle registered against what is left means the caller can retry the
    // same cancel rather than being told the ladder is gone when it is not.
    this.#scaleOrderGroups.set(params.orderId, {
      symbol: group.symbol,
      orderIds: remaining,
      clientOrderIds: remainingClientOrderIds,
    });
    // The signer could not sign a cancel: retryable, not a defect.
    const signerFailure =
      orderCancellation.signerFailure ?? cloidCancellation.signerFailure;
    if (signerFailure) {
      this.#logRetryableSignerFailure('cancelOrder', {
        orderId: params.orderId,
        orderType: params.orderType,
      });
      return createErrorResult(signerFailure, {
        success: false,
        orderId: params.orderId,
      });
    }
    this.#deps.debugLogger.log('Scale group cancel left children resting', {
      groupId: params.orderId,
      remainingOrderIds: remaining.length,
      remainingClientOrderIds: remainingClientOrderIds.length,
      total: group.orderIds.length + group.clientOrderIds.length,
    });

    return createErrorResult(
      new Error(PERPS_ERROR_CODES.ORDER_STRATEGY_CANCEL_INCOMPLETE),
      { success: false, orderId: params.orderId },
    );
  }

  /**
   * Stop a chase session and cancel whatever it still has resting.
   *
   * @param params - Cancellation parameters, with `orderId` carrying the session handle.
   * @returns A promise that resolves to the result.
   */
  async #cancelChaseOrder(
    params: CancelOrderParams,
  ): Promise<CancelOrderResult> {
    if (this.#terminatedChaseHandles.has(params.orderId)) {
      return { success: true, orderId: params.orderId };
    }
    const existingTermination = this.#chaseTerminations.get(params.orderId);
    if (existingTermination) {
      return await existingTermination;
    }

    const termination = this.#performChaseTermination(params);
    this.#chaseTerminations.set(params.orderId, termination);
    try {
      const result = await termination;
      if (result.success) {
        this.#terminatedChaseHandles.add(params.orderId);
      }
      return result;
    } finally {
      this.#chaseTerminations.delete(params.orderId);
      this.#notifyChaseChange();
    }
  }

  /**
   * Own one Chase termination after concurrent callers have been deduplicated.
   *
   * @param params - Cancellation parameters with a stable Chase handle.
   * @returns The single underlying termination result.
   */
  async #performChaseTermination(
    params: CancelOrderParams,
  ): Promise<CancelOrderResult> {
    const session = this.#chaseSessions.get(params.orderId);
    if (!session) {
      throw new Error(PERPS_ERROR_CODES.ORDER_STRATEGY_HANDLE_UNKNOWN);
    }

    // Stopped first: a tick that fired between here and the cancel below would
    // otherwise re-place the very order being cancelled.
    this.#stopChaseSession(params.orderId);

    // A tick can own the child cancel, its remainder read, or a replacement
    // placement. Join it before interpreting a null orderId as a known ending.
    await this.#chaseTickQueue;
    if (session.unresolvedSubmission) {
      await this.#reconcileChaseSubmission(params.orderId, session);
      if (session.unresolvedSubmission) {
        return createErrorResult(
          new Error(PERPS_ERROR_CODES.ORDER_STRATEGY_CANCEL_INCOMPLETE),
          { success: false, orderId: params.orderId },
        );
      }
    }

    if (session.orderId === null) {
      if (session.unresolvedOrderId !== undefined) {
        // Leave the session registered for a later terminal status read.
        return { success: true, orderId: params.orderId };
      }
      if (isChaseOrderRunning(session)) {
        // Stopped between placements with no outstanding child to reconcile.
        session.status = CHASE_ORDER_STATUS.Canceled;
      }
      const chaseOrder = this.#chaseSnapshot(params.orderId, session);
      session.removeAfterRebalance = true;
      if (await this.#rebalanceChaseSession(session)) {
        this.#chaseSessions.delete(params.orderId);
      }
      return {
        success: true,
        orderId: params.orderId,
        chaseOrder,
      };
    }

    this.#assertProviderLifecycleCurrent(
      session.accountContext.lifecycleGeneration,
      'Chase cancellation setup',
    );
    const currentAddress =
      await this.#walletService.getUserAddressWithDefault();
    if (
      currentAddress.toLowerCase() !==
        session.accountContext.userAddress.toLowerCase() ||
      (this.#clientService.isTestnetMode() ? 'testnet' : 'mainnet') !==
        session.accountContext.network
    ) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
    }
    await this.#ensureReadyForTrading({
      requiresBuilderFee: false,
      accountContext: session.accountContext,
    });
    // Only a refusal leaves an order behind. A child that had already filled or
    // been cancelled is reported as a rejection too, but nothing of it is
    // resting — treating that as a failure would pin the handle open forever on
    // a chase that is entirely finished.
    const cancelOutcome = await this.#cancelChaseChild(session);

    if (cancelOutcome === CancelChildOutcome.Refused) {
      // The order is still resting. The session stays registered — stopped, but
      // still cancellable — so the caller can retry with the same handle.
      this.#deps.debugLogger.log('Chase cancel left its order resting', {
        sessionId: params.orderId,
        orderId: session.orderId,
      });
      await this.#rebalanceChaseSession(session);
      return createErrorResult(
        new Error(PERPS_ERROR_CODES.ORDER_STRATEGY_CANCEL_INCOMPLETE),
        { success: false, orderId: params.orderId },
      );
    }

    // A child the venue reports gone may have filled rather than been
    // cancelled. Once the cancel lands no fill can reach it, so its status now
    // is its ending and its unfilled size is final.
    const remainder = await this.#readOrderRemainder(session.orderId).catch(
      () => undefined,
    );
    const childOrderId = session.orderId;
    session.orderId = null;
    if (remainder?.terminalStatus) {
      session.status = remainder.terminalStatus;
      session.size = remainder.remainingSize ?? '0';
    } else if (cancelOutcome === CancelChildOutcome.Cancelled) {
      session.status = CHASE_ORDER_STATUS.Canceled;
    } else {
      // Without the child's status, a gone child's ending is unknown.
      session.unresolvedOrderId = childOrderId;
    }
    const chaseOrder =
      session.unresolvedOrderId === undefined
        ? this.#chaseSnapshot(params.orderId, session)
        : undefined;
    session.removeAfterRebalance = true;
    if (await this.#rebalanceChaseSession(session)) {
      this.#chaseSessions.delete(params.orderId);
    }
    return {
      success: true,
      orderId: params.orderId,
      ...(chaseOrder ? { chaseOrder } : {}),
    };
  }

  /**
   * Cancel a batch and retain every order that may still be live.
   *
   * A malformed, truncated, or rejected response cannot prove which requests
   * reached the venue, so every requested ID remains recoverable for a retry.
   *
   * @param exchangeClient - Client that owns the orders.
   * @param requests - Venue cancel requests.
   * @param onError - Optional operation-specific failure classifier.
   * @returns Order IDs that may still be resting.
   */
  async #cancelOrderRequests(
    exchangeClient: ExchangeClient,
    requests: ExchangeCancelRequest[],
    onError?: (error: unknown) => void | Promise<void>,
  ): Promise<number[]> {
    return (
      await this.#cancelOrderRequestBatch(exchangeClient, requests, onError)
    ).remainingOrderIds;
  }

  /**
   * Cancel pending orders by client order ID and retain every request that may
   * still be live.
   *
   * @param exchangeClient - Client that owns the orders.
   * @param requests - Venue cancel-by-CLOID requests.
   * @param onError - Optional operation-specific failure classifier.
   * @returns Client order IDs that may still be resting.
   */
  async #cancelOrderCloidRequests(
    exchangeClient: ExchangeClient,
    requests: ExchangeCancelByCloidRequest[],
    onError?: (error: unknown) => void | Promise<void>,
  ): Promise<Hex[]> {
    return (
      await this.#cancelOrderCloidRequestBatch(
        exchangeClient,
        requests,
        onError,
      )
    ).remainingClientOrderIds;
  }

  /**
   * Cancel pending orders by client order ID, reporting a signer that could
   * not sign the cancel.
   *
   * @param exchangeClient - Client that owns the orders.
   * @param requests - Venue cancel-by-CLOID requests.
   * @param onError - Optional operation-specific failure classifier.
   * @returns Client order IDs that may still be resting, and the signer
   * failure when the signer could not sign the request.
   */
  async #cancelOrderCloidRequestBatch(
    exchangeClient: ExchangeClient,
    requests: ExchangeCancelByCloidRequest[],
    onError?: (error: unknown) => void | Promise<void>,
  ): Promise<{ remainingClientOrderIds: Hex[]; signerFailure?: Error }> {
    if (requests.length === 0) {
      return { remainingClientOrderIds: [] };
    }

    const classifyStatuses = async (
      statuses: unknown[],
      answer: unknown,
    ): Promise<{ remainingClientOrderIds: Hex[]; signerFailure?: Error }> => {
      for (const status of statuses) {
        if (isStatusObject(status) && typeof status.error === 'string') {
          await onError?.(createStatusError(status.error, answer));
        }
      }
      // A signer failure is classified (and reported) once for the request;
      // entries the venue cancelled are not resting either way.
      const signerFailure = await this.#classifyStatusSignerFailure(
        statuses,
        answer,
      );
      return {
        remainingClientOrderIds: requests.flatMap((request, index) =>
          classifyCancelStatus(statuses[index]) === CancelChildOutcome.Refused
            ? [request.cloid]
            : [],
        ),
        ...(signerFailure && { signerFailure }),
      };
    };

    try {
      const result = await exchangeClient.cancelByCloid({
        cancels: requests,
      });
      const statuses = result.response?.data?.statuses ?? [];
      if (result.status !== 'ok' || statuses.length !== requests.length) {
        return {
          remainingClientOrderIds: requests.map((request) => request.cloid),
        };
      }

      return await classifyStatuses(statuses, result);
    } catch (error) {
      await onError?.(error);
      // The SDK throws when any entry failed, with every entry's status.
      const statuses = getCancelStatusesFromError(error, requests.length);
      if (statuses) {
        return await classifyStatuses(statuses, getVenueAnswer(error));
      }
      // The signer could not sign, so nothing was cancelled.
      const signerFailure = await this.#classifySignerFailure(error);
      if (signerFailure) {
        return {
          remainingClientOrderIds: requests.map((request) => request.cloid),
          signerFailure,
        };
      }
      this.#deps.debugLogger.log('Order cancellation by CLOID failed', {
        error: ensureError(
          error,
          'HyperLiquidProvider.cancelOrderCloidRequests',
        ).message,
        clientOrderIds: requests.map((request) => request.cloid),
      });
      return {
        remainingClientOrderIds: requests.map((request) => request.cloid),
      };
    }
  }

  /**
   * Cancel a batch while distinguishing confirmed cancellations from orders
   * that were already gone. Replacement rollback may only restore the former.
   *
   * @param exchangeClient - Client that owns the orders.
   * @param requests - Venue cancel requests.
   * @param onError - Optional operation-specific failure classifier.
   * @returns IDs that may still rest and IDs this call confirmed it cancelled.
   */
  async #cancelOrderRequestBatch(
    exchangeClient: ExchangeClient,
    requests: ExchangeCancelRequest[],
    onError?: (error: unknown) => void | Promise<void>,
  ): Promise<CancelOrderBatchOutcome> {
    if (requests.length === 0) {
      return {
        remainingOrderIds: [],
        cancelledOrderIds: [],
        responseComplete: true,
      };
    }

    const classifyStatuses = async (
      statuses: unknown[],
      answer: unknown,
    ): Promise<CancelOrderBatchOutcome> => {
      for (const status of statuses) {
        if (isStatusObject(status) && typeof status.error === 'string') {
          await onError?.(createStatusError(status.error, answer));
        }
      }
      // A signer failure is classified (and reported) once for the request;
      // entries the venue cancelled still count as cancelled.
      const signerFailure = await this.#classifyStatusSignerFailure(
        statuses,
        answer,
      );
      const remainingOrderIds: number[] = [];
      const cancelledOrderIds: number[] = [];
      requests.forEach((request, index) => {
        const outcome = classifyCancelStatus(statuses[index]);
        if (outcome === CancelChildOutcome.Refused) {
          remainingOrderIds.push(request.o);
        } else if (outcome === CancelChildOutcome.Cancelled) {
          cancelledOrderIds.push(request.o);
        }
      });
      return {
        remainingOrderIds,
        cancelledOrderIds,
        responseComplete: true,
        ...(signerFailure && { signerFailure }),
      };
    };

    try {
      const result = await exchangeClient.cancel({ cancels: requests });
      const statuses = result.response?.data?.statuses ?? [];
      if (result.status !== 'ok' || statuses.length !== requests.length) {
        return {
          remainingOrderIds: requests.map((request) => request.o),
          cancelledOrderIds: [],
          responseComplete: false,
        };
      }

      return await classifyStatuses(statuses, result);
    } catch (error) {
      await onError?.(error);
      // The SDK throws when any entry failed, with every entry's status.
      const statuses = getCancelStatusesFromError(error, requests.length);
      if (statuses) {
        return await classifyStatuses(statuses, getVenueAnswer(error));
      }
      // The signer could not sign, so nothing was cancelled.
      const signerFailure = await this.#classifySignerFailure(error);
      if (signerFailure) {
        return {
          remainingOrderIds: requests.map((request) => request.o),
          cancelledOrderIds: [],
          responseComplete: false,
          signerFailure,
        };
      }
      this.#deps.debugLogger.log('Order cancellation batch failed', {
        error: ensureError(error, 'HyperLiquidProvider.cancelOrderRequests')
          .message,
        orderIds: requests.map((request) => request.o),
      });
      return {
        remainingOrderIds: requests.map((request) => request.o),
        cancelledOrderIds: [],
        responseComplete: false,
      };
    }
  }

  /**
   * Read an order ID out of one `order` action status entry.
   *
   * @param status - A single status from the exchange response.
   * @returns The order ID, or undefined when the entry rested nothing.
   */
  #readOrderPlacementOutcome(
    status: unknown,
  ): OrderPlacementOutcome | undefined {
    if (!isStatusObject(status)) {
      return undefined;
    }

    for (const state of ['resting', 'filled'] as const) {
      if (!hasProperty(status, state)) {
        continue;
      }
      const order = status[state];
      if (
        isStatusObject(order) &&
        typeof order.oid === 'number' &&
        Number.isSafeInteger(order.oid) &&
        order.oid >= 0
      ) {
        return { orderId: order.oid.toString(), state };
      }
    }
    return undefined;
  }

  /**
   * Classify one TP/SL placement response.
   *
   * HyperLiquid acknowledges a resting trigger with the bare
   * `waitingForTrigger` string, which is successful but carries no order ID.
   * Other placement paths still require a resting or filled ID.
   *
   * @param status - A single status from the exchange response.
   * @returns The TP/SL-specific placement outcome.
   */
  #readTpslOrderPlacementOutcome(status: unknown): TpslOrderPlacementOutcome {
    const placement = this.#readOrderPlacementOutcome(status);
    if (placement) {
      return placement;
    }
    if (status === 'waitingForTrigger') {
      return { state: 'waitingForTrigger' };
    }
    if (isStatusObject(status) && hasProperty(status, 'error')) {
      return { state: 'rejected' };
    }
    return { state: 'unknown' };
  }

  /**
   * Preserve the raw statuses carried by the SDK's bulk rejection.
   *
   * @param error - SDK exchange error.
   * @returns Exact reported statuses, or undefined for no authoritative batch.
   */
  #readOrderErrorStatuses(error: unknown): unknown[] | undefined {
    const response =
      error instanceof Error && hasProperty(error, 'response')
        ? error.response
        : undefined;
    return isStatusObject(response) &&
      isStatusObject(response.response) &&
      response.response.type === 'order' &&
      isStatusObject(response.response.data) &&
      Array.isArray(response.response.data.statuses)
      ? response.response.data.statuses
      : undefined;
  }

  /**
   * Distinguish a venue rejection from ambiguous transport failure.
   *
   * @param error - SDK exchange error.
   * @returns Whether the venue authoritatively rejected the entire action.
   */
  #isDefinitiveOrderRejection(error: unknown): boolean {
    const response =
      error instanceof Error && hasProperty(error, 'response')
        ? error.response
        : undefined;
    return (
      isStatusObject(response) &&
      response.status === 'err' &&
      typeof response.response === 'string'
    );
  }

  /**
   * Apply both signer invalidation and account-shape classification to writes.
   *
   * @param error - Failed protection write.
   * @param accountContext - Account and network that authorized the write.
   * @returns Actionable error retaining the venue message when unmapped.
   */
  async #classifyProtectionWriteError(
    error: unknown,
    accountContext: AccountSupportContext,
  ): Promise<Error> {
    this.#recordUnsupportedAccountFromError(error, accountContext);
    return (
      (await this.#classifySignerFailure(error)) ??
      (isHyperLiquidMultiSigRequiredError(error)
        ? new Error(PERPS_ERROR_CODES.EXCHANGE_MULTI_SIG_REQUIRED)
        : ensureError(error, 'HyperLiquidProvider.updatePositionTPSL'))
    );
  }

  /**
   * Correlate protection outcomes only by final signed cloid and market.
   * Unknown/truncated acknowledgements never acquire ownership from book shape.
   *
   * @param params - Captured request identities and scoped status reader.
   * @param params.outcomes - Classified SDK statuses, possibly truncated.
   * @param params.orders - Exact signed orders, including final cloids.
   * @param params.userAddress - Captured submitting account.
   * @param params.infoClient - Captured venue reader.
   * @param params.assertScope - Account/network/lifecycle fence.
   * @param params.symbol - Requested venue market.
   * @returns Ordered outcomes with exact identities where resolved.
   */
  async #reconcileTpslOrderPlacementOutcomes(params: {
    outcomes: TpslOrderPlacementOutcome[];
    orders: SDKOrderParams[];
    userAddress: Hex;
    infoClient: InfoClient;
    assertScope: () => Promise<void>;
    symbol: string;
  }): Promise<TpslOrderPlacementOutcome[]> {
    const correlated: TpslOrderPlacementOutcome[] = [];
    for (const [index, order] of params.orders.entries()) {
      const outcome = params.outcomes[index] ?? { state: 'unknown' as const };
      if (outcome.state === 'rejected' || outcome.orderId !== undefined) {
        correlated.push(outcome);
        continue;
      }
      let resolved = outcome;
      if (order.c !== undefined) {
        await params.assertScope();
        try {
          const status = await params.infoClient.orderStatus({
            user: params.userAddress,
            oid: order.c,
          });
          await params.assertScope();
          if (status.status === 'order') {
            const row = status.order.order;
            if (
              row.coin === params.symbol &&
              row.cloid?.toLowerCase() === order.c.toLowerCase() &&
              Number.isSafeInteger(row.oid) &&
              row.oid > 0
            ) {
              let state: TpslOrderPlacementOutcome['state'] = 'unknown';
              if (status.order.status === 'filled') {
                state = 'filled';
              } else if (status.order.status === 'open') {
                state = 'resting';
              } else if (
                hasProperty(
                  HISTORICAL_ORDER_STATUS_BY_SDK_STATUS,
                  status.order.status,
                )
              ) {
                const terminal =
                  HISTORICAL_ORDER_STATUS_BY_SDK_STATUS[status.order.status];
                if (terminal === 'canceled' || terminal === 'rejected') {
                  state = 'rejected';
                }
              }
              resolved = { orderId: String(row.oid), state };
            }
          }
        } catch {
          await params.assertScope();
        }
      }
      correlated.push(resolved);
    }
    const ids = correlated.flatMap((outcome) =>
      outcome.orderId ? [outcome.orderId] : [],
    );
    return correlated.map((outcome) =>
      outcome.orderId && ids.filter((id) => id === outcome.orderId).length > 1
        ? { state: 'unknown' }
        : outcome,
    );
  }

  /**
   * Read a valid order ID from a resting or filled placement status.
   *
   * @param status - A single status from the exchange response.
   * @returns The order ID, or undefined when the status has no valid ID.
   */
  #readOrderIdFromStatus(status: unknown): string | undefined {
    return this.#readOrderPlacementOutcome(status)?.orderId;
  }

  /**
   * The builder fee this account pays, after any rewards discount.
   *
   * @returns The fee in tenths of a basis point.
   */
  #getDiscountedBuilderFee(): number {
    if (this.#userFeeDiscountBips === undefined) {
      return BUILDER_FEE_CONFIG.MaxFeeTenthsBps;
    }
    // Shared with the preview so a quoted rate is the rate the venue charges.
    return quantizeBuilderFeeTenthsBps(this.#userFeeDiscountBips);
  }

  /**
   * Resolve the builder payload for the current operation.
   *
   * ADR 0064 removed the dedicated subscription builder: every source — the
   * subscription waiver included — now pays through the standard builder at the
   * resolved fee, and the subscription attribution rides on the order's cloid
   * instead (see {@link #applySubscriptionCloid}). That drops the per-user
   * builder approval the ADR rejected, and lets a partial waiver charge a real
   * blended fee, which a dedicated 0-bips builder could not express.
   *
   * @param setupContext - Account, network, and builder approved for the order.
   * @returns HyperLiquid builder address and fee payload.
   */
  async #getBuilderOrderContext(
    setupContext: BuilderFeeSetupContext,
  ): Promise<{ b: string; f: number }> {
    return {
      b: setupContext.builderAddress,
      f: this.#getDiscountedBuilderFee(),
    };
  }

  /**
   * Whether the operation in flight actually carries a subscription reduction.
   *
   * Winning the comparison is not sufficient. A nearly-spent allowance produces
   * a blend that approaches the full fee without reaching it, so it still wins
   * on `<=` — but its discount rounds to zero bips and
   * {@link #getDiscountedBuilderFee} then charges the undiscounted fee. Marking
   * such an order would tell the fill fan-out a waiver applied when the user
   * paid full price. The marking therefore follows the charged fee, not the
   * winning source.
   *
   * @returns True when the resolved source is `subscription` and it reduced the fee.
   */
  #isSubscriptionFeeSource(): boolean {
    return (
      this.#userFeeResolution?.source === 'subscription' &&
      this.#getDiscountedBuilderFee() < BUILDER_FEE_CONFIG.MaxFeeTenthsBps
    );
  }

  /**
   * Mark an order's cloid for the subscription program when it won the fee.
   *
   * This is the single place a cloid becomes subscription-attributed. Every
   * placement path — primary submit, scale ladder, TP/SL (attached and
   * standalone), batch close, modify/replace, and chase — routes its orders
   * through here, so no path can silently ship an unmarked order while the
   * waiver is being charged, and no other fee source can produce a marked one.
   *
   * A cloid this package generated keeps its trailing entropy, so the Scale
   * ladder's per-rung index and its cancel-by-cloid recovery survive marking.
   * A caller's `OrderParams.clientOrderId` is never rewritten, so those orders
   * go unattributed — which is why `isGenerated` is passed explicitly rather
   * than inferred from the id's leading bytes: a caller is free to supply one
   * that happens to begin with a reserved marker.
   *
   * @param orders - The SDK order payloads about to be submitted.
   * @param generatedCloids - Cloids this package generated for these orders and
   * may therefore re-stamp. Scale ladders and position TP/SL supply these;
   * other paths have no cloid or carry the caller's own.
   * @param marksSubscriptionCloid - Overrides the live fee resolution for a
   * chase replacement, which runs after that resolution has been cleared.
   * @returns The same payloads, with cloids marked when subscription won.
   */
  #applySubscriptionCloid(
    orders: SDKOrderParams[],
    generatedCloids?: ReadonlySet<string>,
    marksSubscriptionCloid?: boolean,
  ): SDKOrderParams[] {
    // A chase replacement decides from the session, because the live resolution
    // was cleared when the caller's `placeOrder` returned. Everything else
    // decides from the resolution in flight.
    const marks = marksSubscriptionCloid ?? this.#isSubscriptionFeeSource();
    if (!marks) {
      // Any other source leaves the id exactly as the caller built it.
      // Position TP/SL already reserves the subscription layout with flag00;
      // the program marker alone never implies a fee reduction.
      return orders;
    }

    return orders.map((order) => ({
      ...order,
      c: markSubscriptionCloid({
        clientOrderId: order.c ?? undefined,
        isGenerated:
          order.c !== undefined && Boolean(generatedCloids?.has(order.c)),
        entropy: uuidv4().replace(/-/gu, ''),
      }),
    }));
  }

  /**
   * Read the account's currently resting orders.
   *
   * @param params - The lookup parameters.
   * @param params.dexName - DEX to query, or null for the main DEX.
   * @returns The raw open orders.
   */
  async #fetchOpenOrders(params: {
    dexName: string | null;
  }): Promise<FrontendOrder[]> {
    const userAddress = await this.#walletService.getUserAddressWithDefault();
    return await this.#clientService.getInfoClient().frontendOpenOrders({
      user: userAddress,
      dex: params.dexName ?? undefined,
    });
  }

  /**
   * Resolve the order id that a `modify` rested the replacement under.
   *
   * HyperLiquid does not edit an order in place: it cancels the target and
   * rests a replacement under a NEW oid, which the SDK's modify response does
   * not carry. The submitted oid therefore names an order that no longer
   * exists, so the only honest source of identity is a post-modify read.
   *
   * An id is returned only when exactly one newly-rested order carries the
   * attributes just submitted. Everything else leaves it absent: a market edit
   * that filled rather than rested, a read that has not caught up yet, or two
   * equally plausible candidates. Novelty is judged against the pre-edit
   * snapshot rather than attributes alone, because an order that was already
   * resting can share a market, side and size with the replacement.
   *
   * @param params - The resolution parameters.
   * @param params.previousOrders - Orders resting immediately before the edit.
   * @param params.dexName - DEX to query, or null for the main DEX.
   * @param params.symbol - Market the edit was submitted against.
   * @param params.isBuy - Direction submitted.
   * @param params.size - Formatted size submitted.
   * @returns The replacement order id, or undefined when it cannot be resolved unambiguously.
   */
  async #resolveReplacementOrderId(params: {
    previousOrders: FrontendOrder[];
    dexName: string | null;
    symbol: string;
    isBuy: boolean;
    size: string;
  }): Promise<string | undefined> {
    try {
      const previousOrderIds = new Set(
        params.previousOrders.map((order) => order.oid.toString()),
      );
      const ordersAfterEdit = await this.#fetchOpenOrders({
        dexName: params.dexName,
      });
      const submittedSize = parseFloat(params.size);
      const candidates = ordersAfterEdit.filter(
        (order) =>
          !previousOrderIds.has(order.oid.toString()) &&
          order.coin === params.symbol &&
          (order.side === 'B') === params.isBuy &&
          parseFloat(order.sz) === submittedSize,
      );

      return candidates.length === 1 ? candidates[0].oid.toString() : undefined;
    } catch (error) {
      // The modify was accepted; only the identity lookup failed. Reporting a
      // failed edit here would misstate an order that really was changed.
      this.#deps.debugLogger.log(
        'Could not resolve the replacement order id after modify:',
        error,
      );
      return undefined;
    }
  }

  /**
   * Edit an existing order (pending/unfilled order)
   *
   * Note: This modifies price/size of a pending order. It CANNOT add TP/SL to an existing order.
   * For adding TP/SL to an existing position, use updatePositionTPSL instead.
   *
   * @param params - The operation parameters.
   * @param params.orderId - The order ID to modify
   * @param params.newOrder - New order parameters (price, size, etc.)
   * @returns A promise that resolves to the result.
   */
  async editOrder(params: EditOrderParams): Promise<OrderResult> {
    try {
      this.#deps.debugLogger.log('Editing order:', params);

      // Validate size is positive (validateOrderParams no longer validates size)
      const size = parseFloat(params.newOrder.size || '0');
      if (size <= 0) {
        return {
          success: false,
          error: PERPS_ERROR_CODES.ORDER_SIZE_POSITIVE,
        };
      }

      // `modify` rebuilds an order as a plain limit/market order, so a trigger
      // on either side of the edit would be silently dropped. Reject a resting
      // trigger order as well as an edit *into* one; cancel and re-place instead.
      if (isTriggerOrderType(params.newOrder.orderType)) {
        return {
          success: false,
          error: PERPS_ERROR_CODES.ORDER_EDIT_TRIGGER_UNSUPPORTED,
        };
      }

      // A strategy placement is not a single resting order, so there is nothing
      // for `modify` to rewrite: it would submit the edit as an ordinary
      // FrontendMarket modification and quietly drop the TWAP schedule, the
      // ladder, or the chase loop the caller asked for. Cancel by the strategy
      // handle and place again.
      if (isStrategyOrderType(params.newOrder.orderType)) {
        return {
          success: false,
          error: PERPS_ERROR_CODES.ORDER_EDIT_STRATEGY_UNSUPPORTED,
        };
      }

      // The WebSocket order cache is the cheap source for the resting order's
      // placement type, but it may be cold or stale.
      const cachedRestingOrder = this.#subscriptionService
        .getOrdersCacheIfInitialized()
        ?.find((order) => order.orderId === params.orderId.toString());
      if (cachedRestingOrder?.isTrigger === true) {
        return {
          success: false,
          error: PERPS_ERROR_CODES.ORDER_EDIT_TRIGGER_UNSUPPORTED,
        };
      }

      // Validate new order parameters
      const validation = validateOrderParams({
        coin: params.newOrder.symbol,
        size: params.newOrder.size,
        price: params.newOrder.price,
        orderType: params.newOrder.orderType,
        triggerPrice: params.newOrder.triggerPrice,
        takeProfitPrice: params.newOrder.takeProfitPrice,
        stopLossPrice: params.newOrder.stopLossPrice,
        takeProfitSize: params.newOrder.takeProfitSize,
        stopLossSize: params.newOrder.stopLossSize,
        tpslLinkage: params.newOrder.tpslLinkage,
        grouping: params.newOrder.grouping,
        timeInForce: params.newOrder.timeInForce,
      });
      if (!validation.isValid) {
        throw new Error(validation.error);
      }

      // Extract DEX name for API calls (main DEX = null)
      const { dex: dexName } = parseAssetName(params.newOrder.symbol);

      // Initialization only — clients and the asset mapping. The signing half
      // of readiness is deferred until after the checks below, so a refused
      // edit never prompts for a signature or writes an approval.
      await this.#ensureReady();

      // What is resting before the edit serves two purposes, and they carry
      // different weight. Verifying the target is REQUIRED when the cache could
      // not do it — an unverified edit can rebuild a protective stop as a plain
      // order — so that read must fail closed. Providing a baseline for the
      // optional orderId resolution is not: when the cache already confirmed the
      // order, a failed read must not sink a modify that would otherwise
      // succeed, exactly as the post-modify lookup does not.
      let ordersBeforeEdit: FrontendOrder[] | undefined;

      if (cachedRestingOrder === undefined) {
        ordersBeforeEdit = await this.#fetchOpenOrders({ dexName });
        const restingOrder = ordersBeforeEdit.find(
          (order) => order.oid.toString() === params.orderId.toString(),
        );

        if (!restingOrder) {
          return {
            success: false,
            error: PERPS_ERROR_CODES.ORDER_EDIT_ORDER_UNVERIFIABLE,
          };
        }

        if (restingOrder.isTrigger) {
          return {
            success: false,
            error: PERPS_ERROR_CODES.ORDER_EDIT_TRIGGER_UNSUPPORTED,
          };
        }
      } else {
        try {
          ordersBeforeEdit = await this.#fetchOpenOrders({ dexName });
        } catch (error) {
          // Only the optional identity baseline is lost. Without it novelty
          // cannot be judged, so the id is omitted below rather than guessed.
          this.#deps.debugLogger.log(
            'Could not read the pre-edit orders baseline:',
            error,
          );
        }
      }

      // Get asset info and prices (uses cache to avoid redundant API calls)
      const meta = await this.#getCachedMeta({ dexName });

      // asset.name format: "BTC" for main DEX, "xyz:XYZ100" for HIP-3
      const assetInfo = meta.universe.find(
        (asset) => asset.name === params.newOrder.symbol,
      );
      if (!assetInfo) {
        throw new Error(
          `Asset ${params.newOrder.symbol} not found in ${
            dexName ?? 'main'
          } DEX universe`,
        );
      }

      const currentPrice = await this.#getOrFetchPrice({
        symbol: params.newOrder.symbol,
        dexName: dexName ?? null,
      });

      // Calculate order parameters using the same helper as placeOrder so the
      // slippage rules stay in one place (bps → decimal, market-only, default).
      // Accept the deprecated decimal `slippage` field too, normalizing to bps.
      const normalizedMaxSlippageBps =
        params.newOrder.maxSlippageBps ??
        (typeof params.newOrder.slippage === 'number'
          ? Math.round(params.newOrder.slippage * BASIS_POINTS_DIVISOR)
          : undefined);
      // calculateOrderPriceAndSize formats with formatHyperLiquidSize, which
      // rounds half-up. On a reduce-only edit that can submit a size above the
      // one requested, which HyperLiquid rejects with "Reduce only order would
      // increase position", so floor onto the size grid first. An opening edit
      // keeps its existing rounding: it has no position ceiling to breach.
      const requestedSize = parseFloat(params.newOrder.size);
      const sizeForSubmission =
        params.newOrder.reduceOnly === true
          ? floorToSizeDecimals(requestedSize, assetInfo.szDecimals)
          : requestedSize;

      // Refuse non-numeric and non-positive sizes before formatting or submit.
      if (!(sizeForSubmission > 0)) {
        return {
          success: false,
          error: PERPS_ERROR_CODES.ORDER_SIZE_POSITIVE,
        };
      }

      const { formattedSize, formattedPrice } = calculateOrderPriceAndSize({
        orderType: params.newOrder.orderType,
        isBuy: params.newOrder.isBuy,
        finalPositionSize: sizeForSubmission,
        currentPrice,
        limitPrice: params.newOrder.price,
        maxSlippageBps: normalizedMaxSlippageBps,
        szDecimals: assetInfo.szDecimals,
      });
      const assetId = await this.#getAssetIdWithRepair({
        symbol: params.newOrder.symbol,
        dexName,
        meta,
      });

      // Build new order parameters
      const newOrder: SDKOrderParams = {
        a: assetId,
        b: params.newOrder.isBuy,
        p: formattedPrice,
        s: formattedSize,
        r: params.newOrder.reduceOnly ?? false,
        // Same TIF logic as placeOrder - see documentation above for details.
        // A limit order honours the caller's time in force; validation above has
        // already rejected one on any other order shape.
        t:
          params.newOrder.orderType === 'limit'
            ? { limit: { tif: toSDKTimeInForce(params.newOrder.timeInForce) } }
            : { limit: { tif: 'FrontendMarket' } }, // True market order
        c: params.newOrder.clientOrderId
          ? params.newOrder.clientOrderId
          : undefined,
      };

      // Every refusal is behind us, so shared trading readiness can run now.
      // HyperLiquid's modify action has no builder field and must not request a
      // builder-fee approval.
      const { accountContext } = await this.#ensureReadyForTrading({
        requiresBuilderFee: false,
      });

      // Submit modification via SDK. The cloid is deliberately left unmarked:
      // `modify` carries no builder field, as the readiness call above records,
      // so no MetaMask fee is charged on this action and marking it would tell
      // the fill fan-out a reduction applied to an order that paid nothing.
      // The replacement inherits the resting order's own attribution.
      await this.#assertNoKnownUnsupportedAccount(
        accountContext,
        'Order modification',
      );
      const exchangeClient = this.#getAccountGuardedExchangeClient(
        accountContext,
        'Order modification dispatch',
      );
      try {
        const result = await exchangeClient.modify({
          oid:
            typeof params.orderId === 'string'
              ? params.orderId
              : params.orderId,
          order: newOrder,
        });

        if (result.status !== 'ok') {
          throw new Error(
            `Order modification failed: ${JSON.stringify(result)}`,
          );
        }
      } catch (error) {
        this.#recordUnsupportedAccountFromError(error, accountContext);
        throw error;
      }

      // `params.orderId` is the order that was just REPLACED, so returning it
      // as OrderResult.orderId (documented as the exchange order ID) names an
      // order the venue has already cancelled. Report the replacement when it
      // can be resolved unambiguously, and otherwise omit the optional id
      // rather than fabricate identity.
      const replacementOrderId =
        ordersBeforeEdit === undefined
          ? undefined
          : await this.#resolveReplacementOrderId({
              previousOrders: ordersBeforeEdit,
              dexName,
              symbol: params.newOrder.symbol,
              isBuy: params.newOrder.isBuy,
              size: formattedSize,
            });

      return {
        success: true,
        ...(replacementOrderId === undefined
          ? {}
          : { orderId: replacementOrderId }),
      };
    } catch (error) {
      const mappedError = await this.#reportWriteError(
        error,
        'editOrder',
        {
          orderId: params.orderId,
          coin: params.newOrder.symbol,
          orderType: params.newOrder.orderType,
        },
        {
          operation: PERPS_ERROR_OPERATION.OrderManagement,
          action: PERPS_ERROR_ACTION.EditOrder,
        },
      );
      return createErrorResult(mappedError, { success: false });
    }
  }

  /**
   * Cancel an order
   *
   * @param params - The operation parameters.
   * @returns A promise that resolves to the result.
   */
  async cancelOrder(params: CancelOrderParams): Promise<CancelOrderResult> {
    // A strategy handle is not an exchange order ID, so it cannot go through
    // the single-order cancel below. Callers that omit `orderType` — every
    // existing one — keep the behaviour they have today.
    if (params.orderType && isStrategyOrderType(params.orderType)) {
      return await this.#cancelStrategyOrder(params);
    }

    // Resolve ownership before the first await. A reprice can change the child
    // ID while an ordinary cancel is in flight; cancelling through the stable
    // session handle stops the loop, joins any replacement, and removes the
    // current child instead of leaving a replacement chasing behind the user.
    // The handle itself matches too: a session waiting to retry a confirmed
    // would-cross refusal owns no child, and cancelling by its handle is the
    // only way to reach it.
    const owningChase = [...this.#chaseSessions.entries()].find(
      ([handle, session]) =>
        handle === params.orderId ||
        session.orderId === params.orderId ||
        session.replacingOrderId === params.orderId ||
        session.retryingOrderId === params.orderId,
    );
    let accountContext: AccountSupportContext | undefined;
    try {
      if (owningChase) {
        const result = await this.#cancelChaseOrder({
          ...params,
          orderId: owningChase[0],
          orderType: 'chase',
        });
        return { ...result, orderId: params.orderId };
      }

      this.#deps.debugLogger.log('Canceling order:', params);

      // Hydrate the asset map before coin validation so a cold start (e.g.
      // service-worker restart with an empty prefetch map) can self-heal
      // without signature prompts on invalid cancels. Trading setup (builder
      // referral and unified-account setup runs only after validation passes,
      // matching placeOrder / editOrder. Cancel has no builder field.
      await this.#ensureReady();

      const coinValidation = validateCoinExists(
        params.symbol,
        this.#symbolToAssetId,
      );
      if (!coinValidation.isValid) {
        throw new Error(coinValidation.error);
      }

      ({ accountContext } = await this.#ensureReadyForTrading({
        requiresBuilderFee: false,
      }));

      const asset = await this.#getAssetIdWithRepair({
        symbol: params.symbol,
        dexName: parseAssetName(params.symbol).dex,
      });

      await this.#assertNoKnownUnsupportedAccount(
        accountContext,
        'Order cancellation',
      );
      const exchangeClient = this.#getAccountGuardedExchangeClient(
        accountContext,
        'Order cancellation dispatch',
      );
      const result = await exchangeClient.cancel({
        cancels: [
          {
            a: asset,
            o: parseInt(params.orderId, 10),
          },
        ],
      });

      const status: unknown = result.response?.data?.statuses?.[0];
      if (status === 'success') {
        return {
          success: true,
          orderId: params.orderId,
        };
      }

      // HyperLiquid usually rejects a cancel without throwing: the status entry
      // carries the raw exchange string (e.g. "multi-sig required"). Map it the
      // same way as a thrown rejection so callers get a standardized code
      // instead of a generic message.
      const rawError =
        isStatusObject(status) && typeof status.error === 'string'
          ? status.error
          : 'Order cancellation failed';

      return createErrorResult(
        await this.#mapStatusError(rawError, result, accountContext),
        {
          success: false,
          orderId: params.orderId,
        },
      );
    } catch (error) {
      if (accountContext) {
        this.#recordUnsupportedAccountFromError(error, accountContext);
      }
      const mappedError = await this.#reportWriteError(
        error,
        'cancelOrder',
        {
          orderId: params.orderId,
          coin: params.symbol,
        },
        {
          operation: PERPS_ERROR_OPERATION.OrderManagement,
          action: PERPS_ERROR_ACTION.CancelOrder,
        },
      );
      return createErrorResult(mappedError, {
        success: false,
        orderId: params.orderId,
      });
    }
  }

  /**
   * Cancel multiple orders in a single batch API call
   * Optimized implementation that uses HyperLiquid's batch cancel endpoint
   *
   * @param params - The operation parameters.
   * @returns A promise that resolves to the result.
   */
  async cancelOrders(
    params: BatchCancelOrdersParams,
  ): Promise<CancelOrdersResult> {
    this.#deps.debugLogger.log('Batch canceling orders:', {
      count: params.length,
    });

    if (params.length === 0) {
      return {
        success: false,
        successCount: 0,
        failureCount: 0,
        results: [],
      };
    }

    const results: CancelOrdersResult['results'] = params.map((order) => ({
      orderId: order.orderId,
      symbol: order.symbol,
      success: false,
      error: PERPS_ERROR_CODES.BATCH_CANCEL_FAILED,
    }));

    // Resolve Chase ownership before the first await. A queued reprice may
    // replace the child ID, but the stable session handle still reaches it —
    // including a session waiting to retry a confirmed would-cross refusal,
    // which owns no child and is reachable only by its handle.
    const chaseSessions = [...this.#chaseSessions.entries()];
    const chaseRoutes = params.flatMap((order, index) => {
      const owner = chaseSessions.find(
        ([handle, session]) =>
          handle === order.orderId ||
          session.orderId === order.orderId ||
          session.replacingOrderId === order.orderId ||
          session.retryingOrderId === order.orderId,
      );
      return owner ? [{ handle: owner[0], index, order }] : [];
    });
    const chaseIndexes = new Set(chaseRoutes.map(({ index }) => index));

    try {
      const issuedAccount = await this.#captureAccountContext();
      await this.#assertAccountContextCurrent(
        issuedAccount,
        'Batch order cancellation',
      );
      for (const handle of new Set(chaseRoutes.map((route) => route.handle))) {
        this.#stopChaseSession(handle);
      }
      for (const { handle, index, order } of chaseRoutes) {
        const result = await this.#cancelStrategyOrder({
          orderId: handle,
          symbol: order.symbol,
          orderType: 'chase',
        });
        results[index] = {
          orderId: order.orderId,
          symbol: order.symbol,
          success: result.success,
          ...(result.error === undefined ? {} : { error: result.error }),
        };
      }

      const ordinaryOrders = params.flatMap((order, index) =>
        chaseIndexes.has(index) ? [] : [{ index, order }],
      );
      if (ordinaryOrders.length > 0) {
        // Cancellation carries no builder context, so it must not prompt for a
        // fee approval that the action cannot use.
        const { accountContext } = await this.#ensureReadyForTrading({
          requiresBuilderFee: false,
          accountContext: issuedAccount,
        });
        const cancelRequests = await Promise.all(
          ordinaryOrders.map(async ({ order }) => {
            const asset = await this.#getAssetIdWithRepair({
              symbol: order.symbol,
              dexName: parseAssetName(order.symbol).dex,
            });
            return {
              a: asset,
              o: parseInt(order.orderId, 10),
            };
          }),
        );
        await this.#assertNoKnownUnsupportedAccount(
          accountContext,
          'Batch order cancellation',
        );
        const exchangeClient = this.#getAccountGuardedExchangeClient(
          accountContext,
          'Batch order cancellation dispatch',
        );
        let statuses: unknown[] | undefined;
        let answer: unknown;
        try {
          const result = await exchangeClient.cancel({
            cancels: cancelRequests,
          });
          answer = result;
          const returnedStatuses = result.response?.data?.statuses ?? [];
          statuses =
            result.status === 'ok' &&
            returnedStatuses.length === ordinaryOrders.length
              ? returnedStatuses
              : undefined;
        } catch (error) {
          // The SDK throws when any entry failed, with every entry's status.
          answer = getVenueAnswer(error);
          statuses = getCancelStatusesFromError(error, ordinaryOrders.length);
          if (!statuses) {
            this.#recordUnsupportedAccountFromError(error, accountContext);
            throw error;
          }
        }

        if (statuses) {
          // One signature covers the batch, so a signer failure is classified
          // (and reported to the host) once. Each entry keeps its own result.
          const signerFailure = await this.#classifyStatusSignerFailure(
            statuses,
            answer,
          );
          for (const [
            statusIndex,
            { index, order },
          ] of ordinaryOrders.entries()) {
            const status: unknown = statuses[statusIndex];
            const success = status === 'success';
            const statusError =
              isStatusObject(status) && typeof status.error === 'string'
                ? createStatusError(status.error, answer)
                : undefined;
            let error: string = PERPS_ERROR_CODES.BATCH_CANCEL_FAILED;
            if (statusError) {
              this.#recordUnsupportedAccountFromError(
                statusError,
                accountContext,
              );
              error =
                signerFailure && (await this.#isSignerFailure(statusError))
                  ? signerFailure.message
                  : this.#mapError(statusError).message;
            }
            results[index] = {
              orderId: order.orderId,
              symbol: order.symbol,
              success,
              ...(success ? {} : { error }),
            };
          }
        }
      }
    } catch (error) {
      const mappedError = await this.#reportWriteError(
        error,
        'cancelOrders',
        {
          orderCount: params.length,
        },
        {
          operation: PERPS_ERROR_OPERATION.OrderManagement,
          action: PERPS_ERROR_ACTION.CancelOrder,
        },
      );
      for (const result of results) {
        if (
          !result.success &&
          result.error === PERPS_ERROR_CODES.BATCH_CANCEL_FAILED
        ) {
          result.error =
            error instanceof Error
              ? mappedError.message
              : PERPS_ERROR_CODES.BATCH_CANCEL_FAILED;
        }
      }
    }

    const successCount = results.filter(({ success }) => success).length;
    return {
      success: successCount > 0,
      successCount,
      failureCount: results.length - successCount,
      results,
    };
  }

  async closePositions(
    params: ClosePositionsParams,
  ): Promise<ClosePositionsResult> {
    // Declare outside try block so it's accessible in catch block
    let positionsToClose: Position[] = [];
    let accountContext: AccountSupportContext | undefined;
    const unavailableResults: ClosePositionsResult['results'] = [];

    try {
      // Batch preparation needs trading readiness but not builder approval yet.
      // The provider-owned market policy is resolved from the positions below.
      ({ accountContext } = await this.#ensureReadyForTrading({
        requiresBuilderFee: false,
      }));

      // Selected symbols only need the DEXes they belong to. Loading every
      // market group would refuse a BTC close when an unrelated HIP-3 DEX
      // cannot be read. closeAll / empty symbols still need a complete
      // snapshot so a missed DEX cannot be reported as "nothing to close".
      // Per-DEX loads are independent: a requested xyz outage must not
      // abort a BTC close in the same symbols list.
      //
      // Tagged targets name exactly the positions to close and win over both
      // `symbols` and `closeAll`. An empty list, or an empty match (every
      // target names another venue), closes nothing: a missing symbol list is
      // close-all, and a target list must not be read that way.
      const selection = resolveCloseSelection(params);
      if (hasConflictingBatchRoute(params)) {
        return batchRouteRefusal();
      }
      let requestedSymbols: string[] | undefined;
      if (selection.kind === 'none') {
        requestedSymbols = [];
      } else if (selection.kind === 'targets') {
        requestedSymbols = selection.targets
          .filter(
            (target) =>
              target.providerId === undefined ||
              target.providerId === this.protocolId,
          )
          .map((target) => target.symbol);
      } else if (selection.kind === 'symbols') {
        requestedSymbols = selection.symbols;
      }
      let positions: Position[];
      if (requestedSymbols === undefined) {
        positions = await this.#getPositionsForOperation();
      } else {
        const dexNames = [
          ...new Set(
            requestedSymbols.map((symbol) => parseAssetName(symbol).dex ?? ''),
          ),
        ];
        const settled = await Promise.allSettled(
          dexNames.map((dexName) => this.#getPositionsForOperation(dexName)),
        );
        positions = [];
        settled.forEach((outcome, index) => {
          if (outcome.status === 'fulfilled') {
            positions.push(...outcome.value);
            return;
          }
          const message =
            outcome.reason instanceof Error
              ? outcome.reason.message
              : String(outcome.reason);
          if (message !== PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE) {
            throw outcome.reason;
          }
          const failedDex = dexNames[index];
          for (const symbol of requestedSymbols) {
            if ((parseAssetName(symbol).dex ?? '') === failedDex) {
              unavailableResults.push({
                symbol,
                success: false,
                error: PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE,
              });
            }
          }
        });
      }

      positionsToClose =
        requestedSymbols === undefined
          ? positions
          : positions.filter((pos) => requestedSymbols.includes(pos.symbol));

      this.#deps.debugLogger.log('Batch closing positions:', {
        count: positionsToClose.length,
        closeAll: params.closeAll,
        coins: params.symbols,
      });

      if (positionsToClose.length === 0) {
        if (unavailableResults.length === 0) {
          return {
            success: false,
            successCount: 0,
            failureCount: 0,
            results: [],
          };
        }
        return {
          success: false,
          successCount: 0,
          failureCount: unavailableResults.length,
          error: PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE,
          results: unavailableResults,
        };
      }

      // Pre-fetch meta for all unique DEXs to avoid N API calls in loop
      const uniqueDexs = [
        ...new Set(
          positionsToClose.map(
            (pos) => parseAssetName(pos.symbol).dex ?? 'main',
          ),
        ),
      ];
      await Promise.all(
        uniqueDexs.map((dex) =>
          this.#getCachedMeta({ dexName: dex === 'main' ? null : dex }),
        ),
      );

      // Freed-margin transfer for each submitted order, or null when that order
      // needs none. One entry per order rather than one per HIP-3 position: a
      // compacted list read with the response-status index credits the wrong
      // order in a mixed main-DEX/HIP-3 batch.
      const orderedHip3Transfers: ({
        sourceDex: string;
        freedMargin: number;
      } | null)[] = [];

      // Build orders array, plus the positions each order closes so response
      // statuses stay index-aligned when a position is skipped below
      const orders: SDKOrderParams[] = [];
      const feePolicyContexts: OrderParams[] = [];
      const orderedPositions: Position[] = [];
      // Positions no order could be built for. Reported as failures so a caller
      // cannot read "closed everything" from a result that left one open.
      const skippedResults: ClosePositionsResult['results'] = [];

      for (const position of positionsToClose) {
        // Extract DEX name for HIP-3 positions
        const { dex: dexName } = parseAssetName(position.symbol);
        const isHip3Position = position.symbol.includes(':');

        // Get asset info for formatting (uses cache populated above)
        const meta = await this.#getCachedMeta({ dexName });

        const assetInfo = meta.universe.find(
          (asset) => asset.name === position.symbol,
        );
        if (!assetInfo) {
          throw new Error(
            `Asset ${position.symbol} not found in ${
              dexName ?? 'main'
            } DEX universe`,
          );
        }

        // Get asset ID
        const assetId = await this.#getAssetIdWithRepair({
          symbol: position.symbol,
          dexName,
          meta,
        });

        // Calculate position details (always full close)
        const positionSize = parseFloat(position.size);
        const isBuy = positionSize < 0; // Close opposite side
        const closeSize = Math.abs(positionSize);
        const totalMarginUsed = parseFloat(position.marginUsed);

        // formatHyperLiquidSize() below rounds half-up, so floor onto the size
        // grid first: a reduce-only order rounded above the position is rejected
        // with "Reduce only order would increase position".
        const flooredCloseSize = floorToSizeDecimals(
          closeSize,
          assetInfo.szDecimals,
        );

        // A dust position worth less than one size increment floors to 0, which
        // would submit a zero-size order. Skip it rather than sending an order
        // the exchange must reject; the remaining positions still close, and the
        // skip is reported as a failure below.
        if (flooredCloseSize <= 0) {
          this.#deps.debugLogger.log(
            'Skipping position smaller than one size increment',
            { coin: position.symbol, size: position.size },
          );
          skippedResults.push({
            symbol: position.symbol,
            success: false,
            error: PERPS_ERROR_CODES.ORDER_SIZE_POSITIVE,
          });
          continue;
        }

        // Track this order's HIP-3 transfer, if it needs one (a full position
        // close frees all of its margin). Pushed below alongside the order so the
        // two stay index-aligned.
        const hip3Transfer =
          isHip3Position && dexName && !this.#useUnifiedAccount
            ? { sourceDex: dexName, freedMargin: totalMarginUsed }
            : null;

        const currentPrice = await this.#getOrFetchPrice({
          symbol: position.symbol,
          dexName: dexName ?? null,
        });

        // Calculate order price with slippage
        const slippage = ORDER_SLIPPAGE_CONFIG.DefaultMarketSlippageBps / 10000;
        const orderPrice = isBuy
          ? currentPrice * (1 + slippage)
          : currentPrice * (1 - slippage);

        const formattedSize = formatHyperLiquidSize({
          size: flooredCloseSize,
          szDecimals: assetInfo.szDecimals,
        });

        const formattedPrice = formatHyperLiquidPrice({
          price: orderPrice,
          szDecimals: assetInfo.szDecimals,
        });

        // Build reduce-only order
        orders.push({
          a: assetId,
          b: isBuy,
          p: formattedPrice,
          s: formattedSize,
          r: true, // reduceOnly
          t: { limit: { tif: 'Ioc' } }, // Immediate or cancel for market-like execution
        });
        feePolicyContexts.push({
          symbol: position.symbol,
          isBuy,
          size: formattedSize,
          orderType: 'market',
          reduceOnly: true,
        });
        orderedPositions.push(position);
        orderedHip3Transfers.push(hip3Transfer);
      }

      // Every position was smaller than one size increment. Return their
      // failures rather than an empty result, which would be indistinguishable
      // from "no positions matched".
      if (orders.length === 0) {
        return {
          success: false,
          successCount: 0,
          failureCount: skippedResults.length + unavailableResults.length,
          results: [...skippedResults, ...unavailableResults],
        };
      }

      // HyperLiquid accepts one builder context for the whole close batch.
      // Resolve every position context and charge the batch when any included
      // policy charges, preserving deterministic behavior for future policies
      // that vary by market or route.
      const chargesMetamaskBuilderFee = feePolicyContexts.some(
        (context) =>
          this.#resolveOrderFeePolicy(context).chargesMetamaskBuilderFee,
      );
      let builder: BuilderOrderContext | undefined;
      if (chargesMetamaskBuilderFee) {
        await this.#assertNoKnownUnsupportedAccount(
          accountContext,
          'Batch close setup',
        );
        const builderFeeSetupContext = await this.#ensureBuilderFeeSetup(
          undefined,
          {},
          accountContext,
        );
        await this.#assertNoKnownUnsupportedAccount(
          accountContext,
          'Batch close setup',
        );
        builder = await this.#getBuilderOrderContext(builderFeeSetupContext);
      }

      // Single batch API call
      await this.#assertNoKnownUnsupportedAccount(
        accountContext,
        'Batch close submission',
      );
      const exchangeClient = this.#getAccountGuardedExchangeClient(
        accountContext,
        'Batch close submission dispatch',
      );
      const result = await exchangeClient.order({
        orders: this.#applySubscriptionCloid(orders),
        grouping: 'na',
        ...(builder && { builder }),
      });

      // Parse response statuses (one per order)
      const { statuses } = result.response.data;
      for (const status of statuses) {
        if (hasProperty(status, 'error') && typeof status.error === 'string') {
          this.#recordUnsupportedAccountFromError(
            createStatusError(status.error, result),
            accountContext,
          );
        }
      }
      const successCount = statuses.filter(
        (stat) =>
          isStatusObject(stat) &&
          (hasProperty(stat, 'filled') || hasProperty(stat, 'resting')),
      ).length;
      const failureCount =
        statuses.length -
        successCount +
        skippedResults.length +
        unavailableResults.length;

      // Handle HIP-3 margin transfers for successful closes
      if (!this.#useUnifiedAccount) {
        for (let i = 0; i < statuses.length; i++) {
          const status = statuses[i];
          const isSuccess =
            isStatusObject(status) &&
            (hasProperty(status, 'filled') || hasProperty(status, 'resting'));

          const transfer = orderedHip3Transfers[i];

          if (isSuccess && transfer) {
            const { sourceDex, freedMargin } = transfer;
            this.#deps.debugLogger.log(
              'Position closed successfully, initiating manual auto-transfer back',
              { symbol: orderedPositions[i].symbol, freedMargin },
            );

            // Non-blocking: Transfer freed margin back to main DEX
            await this.#autoTransferBackAfterClose({
              accountContext,
              sourceDex,
              freedMargin,
            });
          }
        }
      }

      // Index submitted and skipped outcomes by symbol so `results` can keep the
      // order of the requested positions: consumers may correlate them by index.
      const submittedResults = new Map(
        statuses.map((status, index) => {
          const success =
            isStatusObject(status) &&
            (hasProperty(status, 'filled') || hasProperty(status, 'resting'));
          const rawStatusError =
            isStatusObject(status) &&
            hasProperty(status, 'error') &&
            typeof status.error === 'string'
              ? status.error
              : undefined;
          const normalizedStatusError =
            rawStatusError === undefined
              ? undefined
              : normalizeHyperLiquidError(
                  createStatusError(rawStatusError, result),
                );
          const outcome = {
            symbol: orderedPositions[index].symbol,
            success,
            error:
              success || normalizedStatusError === undefined
                ? undefined
                : normalizedStatusError.message,
            ...(success || normalizedStatusError === undefined
              ? {}
              : {
                  errorCode: normalizedStatusError.errorCode,
                  ...(normalizedStatusError.errorDetails === undefined
                    ? {}
                    : { errorDetails: normalizedStatusError.errorDetails }),
                }),
          };
          return [
            orderedPositions[index].symbol,
            success || normalizedStatusError === undefined
              ? outcome
              : attachProviderErrorCause(outcome, normalizedStatusError),
          ] as const;
        }),
      );
      const skippedBySymbol = new Map(
        skippedResults.map((skipped) => [skipped.symbol, skipped]),
      );

      return {
        success: successCount > 0,
        successCount,
        failureCount,
        results: [
          ...positionsToClose.flatMap((position) => {
            const outcome =
              submittedResults.get(position.symbol) ??
              skippedBySymbol.get(position.symbol);
            return outcome ? [outcome] : [];
          }),
          ...unavailableResults,
        ],
      };
    } catch (error) {
      if (accountContext) {
        this.#recordUnsupportedAccountFromError(error, accountContext);
      }
      const mappedError = await this.#reportWriteError(
        error instanceof Error
          ? error
          : new Error(PERPS_ERROR_CODES.BATCH_CLOSE_FAILED),
        'closePositions',
        {
          positionCount: positionsToClose.length,
        },
        {
          operation: PERPS_ERROR_OPERATION.PositionManagement,
          action: PERPS_ERROR_ACTION.ClosePosition,
        },
      );
      const normalizedError = normalizeHyperLiquidError(mappedError);
      const { errorDetails } = normalizedError;
      // Return all selected positions as failed, including unavailable DEXes.
      return {
        success: false,
        successCount: 0,
        failureCount: positionsToClose.length + unavailableResults.length,
        error: normalizedError.message,
        errorCode: normalizedError.errorCode,
        ...(errorDetails === undefined ? {} : { errorDetails }),
        results: [
          ...positionsToClose.map((position) => ({
            symbol: position.symbol,
            success: false as const,
            error: normalizedError.message,
            errorCode: normalizedError.errorCode,
            ...(errorDetails === undefined ? {} : { errorDetails }),
          })),
          ...unavailableResults,
        ],
      };
    }
  }

  /**
   * Update TP/SL for an existing position
   *
   * This creates new TP/SL orders for the position using 'positionTpsl' grouping.
   * These are separate orders that will close the position when triggered.
   *
   * Key differences from editOrder:
   * - editOrder: Modifies pending orders (before fill)
   * - updatePositionTPSL: Creates TP/SL orders for filled positions
   *
   * HyperLiquid supports two TP/SL types:
   * 1. 'normalTpsl' - Tied to a parent order (set when placing the order)
   * 2. 'positionTpsl' - Tied to a position (can be set/modified after fill)
   *
   * Partial TP/SL: when `takeProfitSize` or `stopLossSize` is supplied, the
   * orders cannot use 'positionTpsl' (which always covers the whole position and
   * requires size 0). They are submitted as standalone reduce-only trigger orders
   * with 'na' grouping and explicit sizes instead.
   *
   * Note that the pre-cancel sweep clears every standalone reduce-only trigger
   * on the symbol — whether this update is partial or whole-position — not only
   * the ones this method placed. A trigger the caller placed independently
   * through `placeOrder` (for example a manual reduce-only stop) is therefore
   * cancelled too. Only TP/SL children of another pending order are protected.
   *
   * @param params - The operation parameters.
   * @param params.symbol - Asset symbol of the position
   * @param params.takeProfitPrice - TP price (undefined to remove)
   * @param params.stopLossPrice - SL price (undefined to remove)
   * @param params.takeProfitSize - Partial TP size (undefined for the whole position)
   * @param params.stopLossSize - Partial SL size (undefined for the whole position)
   * @returns A promise that resolves to the result.
   */
  async updatePositionTPSL(
    params: UpdatePositionTPSLParams,
  ): Promise<OrderResult> {
    return this.#replacePositionTpsl(params);
  }

  /**
   * Replace one TP/SL leg of a position and leave the other leg untouched.
   *
   * Only triggers on the requested side are cancelled (position-bound ones, and
   * standalone ones so two triggers on one side never rest together). The new
   * leg is placed with 'positionTpsl' grouping and size 0, so it keeps
   * protecting the whole position. The sibling leg keeps its order id. Triggers
   * that belong to a pending order are never touched.
   *
   * @param params - The operation parameters.
   * @param params.symbol - Asset symbol of the position
   * @param params.leg - 'tp' or 'sl'
   * @param params.triggerPrice - New trigger price for the leg
   * @param params.limitPrice - Fill price once triggered; omit for market
   * @param params.expectedPosition - Optional position precondition
   * @returns A promise that resolves to the result.
   */
  async replacePositionTPSLLeg(
    params: ReplacePositionTPSLLegParams,
  ): Promise<OrderResult> {
    const {
      symbol,
      leg,
      triggerPrice,
      limitPrice,
      maxSlippageBps,
      expectedPosition,
    } = params;
    if (leg !== 'tp' && leg !== 'sl') {
      return { success: false, error: `Unknown TP/SL leg: ${String(leg)}` };
    }
    // An empty or non-positive trigger would read as "remove this leg" below.
    // A replace never clears, so refuse it before anything is touched.
    if (!(parseFloat(triggerPrice) > 0)) {
      return {
        success: false,
        error: PERPS_ERROR_CODES.ORDER_TRIGGER_PRICE_POSITIVE,
      };
    }
    if (limitPrice !== undefined && !(parseFloat(limitPrice) > 0)) {
      return { success: false, error: PERPS_ERROR_CODES.ORDER_PRICE_POSITIVE };
    }
    return this.#replacePositionTpsl(
      {
        symbol,
        ...(expectedPosition && { expectedPosition }),
        ...toPositionTpslLegPrices({ leg, triggerPrice }),
      },
      { leg, limitPrice, maxSlippageBps },
    );
  }

  /**
   * Shared write path for {@link updatePositionTPSL} and
   * {@link replacePositionTPSLLeg}. Without a leg scope it replaces every
   * TP/SL on the market; with one it only touches that leg.
   *
   * @param params - The TP/SL update parameters.
   * @param legScope - Restricts the replace to one leg and its execution.
   * @returns A promise that resolves to the result.
   */
  async #replacePositionTpsl(
    params: UpdatePositionTPSLParams,
    legScope?: PositionTpslLegScope,
  ): Promise<OrderResult> {
    const operationName = legScope
      ? 'replacePositionTPSLLeg'
      : 'updatePositionTPSL';
    const expectedPosition =
      params.expectedPosition === undefined
        ? undefined
        : { ...params.expectedPosition };
    try {
      if (
        params.partialPairLinkage !== undefined &&
        (params.partialPairLinkage !== 'independent' ||
          !params.takeProfitPrice ||
          !params.stopLossPrice ||
          (params.takeProfitSize === undefined &&
            params.stopLossSize === undefined))
      ) {
        throw new Error(
          'Hyperliquid partial pair linkage requires an independently sized TP/SL pair',
        );
      }

      const accountContext = await this.#captureAccountContext();
      const { userAddress } = accountContext;
      const assertScope = async (): Promise<void> =>
        await this.#assertAccountContextCurrent(accountContext, operationName);
      await assertScope();
      this.#deps.debugLogger.log('Updating position TP/SL:', params);

      const {
        symbol,
        takeProfitPrice,
        stopLossPrice,
        takeProfitSize,
        stopLossSize,
        position: livePosition,
      } = params;

      const isPartialTpsl =
        takeProfitSize !== undefined || stopLossSize !== undefined;

      // The price each leg fills at once triggered; undefined executes at
      // market. A whole-position update fills TP as a limit at its trigger and
      // SL at market. A leg replace fills at its limit price, else at market.
      const takeProfitFillPrice = legScope
        ? legScope.limitPrice
        : takeProfitPrice;
      const stopLossFillPrice = legScope?.limitPrice;

      const usesSlippageCap =
        !isPartialTpsl &&
        ((Boolean(takeProfitPrice) && takeProfitFillPrice === undefined) ||
          (Boolean(stopLossPrice) && stopLossFillPrice === undefined));
      const maxSlippageBps = usesSlippageCap
        ? (legScope?.maxSlippageBps ?? params.maxSlippageBps)
        : undefined;
      if (
        maxSlippageBps !== undefined &&
        (!Number.isFinite(maxSlippageBps) ||
          maxSlippageBps < 0 ||
          maxSlippageBps >= BASIS_POINTS_DIVISOR)
      ) {
        return { success: false, error: PERPS_ERROR_CODES.SLIPPAGE_EXCEEDED };
      }

      // Basic initialization only. The trading setup that can prompt a hardware
      // wallet and write the referral / builder-fee approvals is deferred until
      // every validation below has passed, so a rejected update leaves nothing
      // behind.
      await this.#ensureReady();

      // A caller snapshot is only a hint. Use the current-connection DEX slice
      // when available, otherwise query that DEX over HTTP. If neither source
      // answers, fail closed: trusting the snapshot would recreate the stale
      // side/size reduce-only rejection this method is meant to prevent.
      const currentPositions = await this.#getPositionsForOperation(
        parseAssetName(symbol).dex ?? '',
        { revalidateMissingSymbol: symbol },
      );
      const position = currentPositions.find((pos) => pos.symbol === symbol);

      if (
        livePosition &&
        position &&
        parseFloat(position.size) !== parseFloat(livePosition.size)
      ) {
        this.#deps.debugLogger.log(
          'Stale TP/SL position snapshot: using current position',
          {
            symbol,
            snapshotSize: livePosition.size,
            liveSize: position.size,
          },
        );
      }

      await assertScope();
      assertExpectedPosition(expectedPosition, position);
      if (!position) {
        throw new Error(PERPS_ERROR_CODES.POSITION_NOT_FOUND);
      }

      const positionSize = Math.abs(parseFloat(position.size));
      const isLong = parseFloat(position.size) > 0;

      // Partial TP/SL sizes must be positive, paired with their price, and no
      // larger than the position they close.
      const tpslSizeValidation = validateOrderParams({
        coin: symbol,
        size: positionSize.toString(),
        takeProfitPrice,
        stopLossPrice,
        takeProfitSize,
        stopLossSize,
      });
      if (!tpslSizeValidation.isValid) {
        return {
          success: false,
          error: tpslSizeValidation.error,
        };
      }

      // Get clients for API calls (#ensureReady already called at method start).
      // Holding the exchange client reference is not itself a write; it is only
      // used below, after the trading setup has run.
      const infoClient = this.#clientService.getInfoClient();
      await assertScope();

      // Extract DEX name for API calls (main DEX = null)
      const { dex: dexName } = parseAssetName(symbol);

      // Asset info is resolved before the pre-cancel sweep so a partial size
      // that rounds away at the asset precision is rejected while the
      // position's existing triggers are still in place. Rejecting it after the
      // sweep would leave the position unprotected with nothing put back.
      const meta = await this.#getCachedMeta({ dexName });

      // Check if meta is an error response (string) or doesn't have universe property
      if (
        !meta ||
        typeof meta === 'string' ||
        !meta.universe ||
        !Array.isArray(meta.universe)
      ) {
        this.#deps.debugLogger.log(
          'Failed to fetch metadata for asset mapping',
          {
            meta,
            dex: dexName ?? 'main',
          },
        );
        throw new Error(
          `Failed to fetch market metadata for DEX ${dexName ?? 'main'}`,
        );
      }

      // asset.name format: "BTC" for main DEX, "xyz:XYZ100" for HIP-3
      const assetInfo = meta.universe.find((asset) => asset.name === symbol);
      if (!assetInfo) {
        throw new Error(
          `Asset ${symbol} not found in ${dexName ?? 'main'} DEX universe`,
        );
      }

      const precision = validateOrderPrecision({
        price: legScope?.limitPrice,
        takeProfitPrice,
        stopLossPrice,
        takeProfitSize,
        stopLossSize,
        szDecimals: assetInfo.szDecimals,
      });
      if (!precision.isValid) {
        return {
          success: false,
          error: precision.error,
        };
      }

      const assetId = await this.#getAssetIdWithRepair({
        symbol,
        dexName,
      });

      // Keep whole-position trigger formatting fail-safe too. Venue positions
      // are normally grid-aligned, but flooring guarantees a reduce-only child
      // never exceeds the position if an upstream value is not.
      const fullSize =
        TP_SL_CONFIG.UsePositionBoundTpsl && !isPartialTpsl
          ? '0'
          : formatHyperLiquidSize({
              size: floorToSizeDecimals(positionSize, assetInfo.szDecimals),
              szDecimals: assetInfo.szDecimals,
            });

      // Partial TP/SL orders carry their own size; the rest cover the position.
      // A partial size that rounds away at the asset precision is rejected
      // rather than sent as '0', which the exchange reads as whole-position.
      const resolveTpslSize = (tpslSize?: string): string =>
        tpslSize === undefined
          ? fullSize
          : formatPartialTpslSize({
              size: parseFloat(tpslSize),
              szDecimals: assetInfo.szDecimals,
            });

      // HyperLiquid accepts one builder context for the whole TP/SL action.
      // Position TP/SL has no parent policy to inherit, so resolve every
      // included trigger and charge the batch when any child policy charges.
      const feePolicyContexts = [
        ...(takeProfitPrice
          ? [
              {
                symbol,
                isBuy: !isLong,
                size: resolveTpslSize(takeProfitSize),
                orderType:
                  takeProfitFillPrice === undefined
                    ? 'take_profit_market'
                    : 'take_profit_limit',
                ...(takeProfitFillPrice !== undefined && {
                  price: takeProfitFillPrice,
                }),
                triggerPrice: takeProfitPrice,
                reduceOnly: true,
              } satisfies OrderParams,
            ]
          : []),
        ...(stopLossPrice
          ? [
              {
                symbol,
                isBuy: !isLong,
                size: resolveTpslSize(stopLossSize),
                orderType:
                  stopLossFillPrice === undefined
                    ? 'stop_market'
                    : 'stop_limit',
                ...(stopLossFillPrice !== undefined && {
                  price: stopLossFillPrice,
                }),
                triggerPrice: stopLossPrice,
                reduceOnly: true,
              } satisfies OrderParams,
            ]
          : []),
      ];
      const replacementChargesMetamaskBuilderFee = feePolicyContexts.some(
        (feePolicyContext) =>
          this.#resolveOrderFeePolicy(feePolicyContext)
            .chargesMetamaskBuilderFee,
      );

      // Cancel existing TP/SL orders for this position
      // OPTIMIZATION: Use WebSocket cache first (0 weight), fall back to single-DEX REST (20 weight)
      // Previously: queryUserDataAcrossDexs queried ALL DEXs (20 weight × N DEXs = 40+ weight)
      let cancelRequests: ExchangeCancelRequest[] = [];
      const restorablePositionTpslOrders: RestorableTpslOrder[] = [];
      const restorableStandaloneTpslOrders: RestorableTpslOrder[] = [];

      // Every replacement must cancel first so old and new reduce-only triggers
      // cannot execute together. Retain the exact trigger definitions so a
      // definitively failed replacement can restore confirmed cancellations.
      const captureRestorableTpslOrders = (tpslOrders: Order[]): void => {
        if (!takeProfitPrice && !stopLossPrice) {
          return;
        }

        tpslOrders.forEach((order) => {
          const orderId = Number(order.orderId);
          const orderType = order.triggerOrderType;
          const triggerPrice = order.triggerPrice ?? order.price;
          if (!Number.isSafeInteger(orderId) || !orderType || !triggerPrice) {
            throw new Error(PERPS_ERROR_CODES.TPSL_UPDATE_FAILED);
          }

          const size = order.isPositionTpsl ? '0' : order.remainingSize;
          const isBuy = order.side === 'buy';
          const feePolicyContext = {
            symbol,
            isBuy,
            size,
            orderType,
            triggerPrice,
            reduceOnly: true,
            ...(isLimitExecutionOrderType(orderType) && {
              price: order.price,
            }),
          } satisfies OrderParams;
          const restorableOrder = {
            orderId,
            order: {
              a: assetId,
              b: isBuy,
              p: order.price,
              s: size,
              r: true,
              t: {
                trigger: {
                  isMarket: !isLimitExecutionOrderType(orderType),
                  triggerPx: triggerPrice,
                  tpsl: getTriggerDirection(orderType) === 'stop' ? 'sl' : 'tp',
                },
              },
            },
            chargesMetamaskBuilderFee:
              this.#resolveOrderFeePolicy(feePolicyContext)
                .chargesMetamaskBuilderFee,
          } satisfies RestorableTpslOrder;

          if (order.isPositionTpsl) {
            restorablePositionTpslOrders.push(restorableOrder);
          } else {
            restorableStandaloneTpslOrders.push(restorableOrder);
          }
        });
      };

      // A leg replace cancels only triggers on its own side, so the sibling
      // leg keeps its order. A whole-position update considers both sides.
      const isInLegScope = (orderType: string | undefined): boolean => {
        if (!legScope) {
          return true;
        }
        return Boolean(
          orderType?.includes(legScope.leg === 'tp' ? 'Take Profit' : 'Stop'),
        );
      };

      // Use atomic getter to prevent race condition between check and get
      const cachedOrders =
        this.#subscriptionService.getOrdersCacheIfInitialized(true, {
          userAddress,
        });

      // Replacing TP/SL has to consider standalone ('na' grouping) triggers —
      // left by a partial update or placed independently — which are not
      // position-bound. Telling those apart from a pending order's normalTpsl
      // child requires the parent/child relationship, which only the REST
      // payload carries. The cache path is therefore only safe when the cache
      // shows no such trigger on this market: a partial update always places
      // standalone triggers, and a whole-position update must still clear any
      // standalone leftovers instead of letting them fire beside the new
      // position-bound orders.
      const cacheShowsStandaloneTriggers = Boolean(
        cachedOrders?.some(
          (order) =>
            order.symbol === symbol &&
            order.reduceOnly === true &&
            order.isTrigger === true &&
            order.isPositionTpsl !==
              Boolean(TP_SL_CONFIG.UsePositionBoundTpsl) &&
            order.detailedOrderType &&
            (order.detailedOrderType.includes('Take Profit') ||
              order.detailedOrderType.includes('Stop')) &&
            isInLegScope(order.detailedOrderType),
        ),
      );

      if (
        cachedOrders === null ||
        isPartialTpsl ||
        cacheShowsStandaloneTriggers
      ) {
        // Fallback: Query only the specific DEX (20 weight instead of 40+)
        this.#deps.debugLogger.log(
          cachedOrders === null
            ? 'WebSocket cache not initialized, falling back to single-DEX REST query'
            : 'TP/SL update needs parent/child order context: using single-DEX REST query',
          { dex: dexName ?? 'main', isPartialTpsl },
        );

        const openOrders = await infoClient.frontendOpenOrders({
          user: userAddress,
          dex: dexName ?? undefined,
        });

        // Orders that belong to a pending parent order (normalTpsl children) are
        // also listed at the top level, so collect their IDs to exclude them:
        // they protect that pending order, not this position.
        const childOrderIds = collectChildOrderIds(openOrders);

        // Filter using raw SDK response properties
        const tpslOrders = openOrders.filter(
          (order) =>
            order.coin === symbol &&
            order.reduceOnly &&
            // Position-bound TP/SL always qualifies, and so do standalone
            // triggers on this market (they belong to the position too, whether
            // this update is partial or whole) — but never another order's
            // TP/SL children.
            (order.isPositionTpsl ===
              Boolean(TP_SL_CONFIG.UsePositionBoundTpsl) ||
              !childOrderIds.has(order.oid)) &&
            order.isTrigger &&
            (order.orderType.includes('Take Profit') ||
              order.orderType.includes('Stop')) &&
            isInLegScope(order.orderType),
        );

        captureRestorableTpslOrders(
          tpslOrders.map((order) => adaptOrderFromSDK(order, position)),
        );
        cancelRequests = tpslOrders.map((order) => ({
          a: assetId,
          o: order.oid,
        }));
      } else {
        // WebSocket cache available - use it (no API call, 0 weight)
        this.#deps.debugLogger.log(
          'Using WebSocket cache for TP/SL orders lookup',
          { cachedOrdersCount: cachedOrders.length },
        );

        // Filter using normalized Order type properties, matching the REST fallback criteria:
        // - symbol matches
        // - isTrigger === true
        // - reduceOnly === true
        // - isPositionTpsl matches the configured mode (only cancel position-bound TP/SL,
        //   not normalTpsl children that belong to pending limit orders)
        // - detailedOrderType contains 'Take Profit' or 'Stop'
        const tpslOrders = cachedOrders.filter(
          (order) =>
            order.symbol === symbol &&
            order.reduceOnly === true &&
            order.isTrigger === true &&
            order.isPositionTpsl ===
              Boolean(TP_SL_CONFIG.UsePositionBoundTpsl) &&
            order.detailedOrderType &&
            (order.detailedOrderType.includes('Take Profit') ||
              order.detailedOrderType.includes('Stop')) &&
            isInLegScope(order.detailedOrderType),
        );
        captureRestorableTpslOrders(tpslOrders);
        cancelRequests = tpslOrders.map((order) => ({
          a: assetId,
          o: parseInt(order.orderId, 10),
        }));
      }

      // Build orders array for TP/SL
      const orders: SDKOrderParams[] = [];

      const formatLegPrice = (price: string): string =>
        formatHyperLiquidPrice({
          price,
          szDecimals: assetInfo.szDecimals,
        });
      const legOrderPrice = (
        triggerPx: string,
        fillPrice: string | undefined,
      ): string => {
        // Standalone partial triggers retain their trigger as the fill price.
        if (fillPrice !== undefined) {
          return formatLegPrice(fillPrice);
        }
        if (isPartialTpsl) {
          return triggerPx;
        }

        // Derive the cap from the wire trigger and round toward it so the
        // submitted limit cannot widen the chosen tolerance. Integers are
        // always valid prices, even when the significant-figure grid is wider.
        const tolerance = new BigNumber(
          maxSlippageBps ?? ORDER_SLIPPAGE_CONFIG.DefaultTpslSlippageBps,
        ).times(1 / BASIS_POINTS_DIVISOR);
        const boundary = new BigNumber(triggerPx).times(
          isLong ? tolerance.negated().plus(1) : tolerance.plus(1),
        );
        // Use the decimal exponent so a boundary just below a power of ten
        // keeps its tick. A floating-point conversion can round it up.
        const priceDecimals = Math.max(
          0,
          Math.min(
            DECIMAL_PRECISION_CONFIG.MaxPriceDecimals - assetInfo.szDecimals,
            DECIMAL_PRECISION_CONFIG.MaxSignificantFigures -
              1 -
              (boundary.e ?? 0),
          ),
        );
        return boundary
          .shiftedBy(priceDecimals)
          .integerValue(isLong ? BigNumber.ROUND_CEIL : BigNumber.ROUND_FLOOR)
          .shiftedBy(-priceDecimals)
          .toFixed();
      };

      // Take Profit order
      if (takeProfitPrice) {
        const triggerPx = formatLegPrice(takeProfitPrice);
        const tpOrder: SDKOrderParams = {
          a: assetId,
          b: !isLong, // Opposite side to close position
          p: legOrderPrice(triggerPx, takeProfitFillPrice),
          s: resolveTpslSize(takeProfitSize),
          r: true, // Always reduce-only for position TP
          t: {
            trigger: {
              isMarket: takeProfitFillPrice === undefined,
              triggerPx,
              tpsl: 'tp',
            },
          },
        };
        orders.push(tpOrder);
      }

      // Stop Loss order
      if (stopLossPrice) {
        const triggerPx = formatLegPrice(stopLossPrice);
        const slOrder: SDKOrderParams = {
          a: assetId,
          b: !isLong, // Opposite side to close position
          p: legOrderPrice(triggerPx, stopLossFillPrice),
          s: resolveTpslSize(stopLossSize),
          r: true, // Always reduce-only for position SL
          t: {
            trigger: {
              isMarket: stopLossFillPrice === undefined,
              triggerPx,
              tpsl: 'sl',
            },
          },
        };
        orders.push(slOrder);
      }

      for (const order of orders) {
        const price = Number(order.p);
        if (!(Number.isFinite(price) && price > 0)) {
          return {
            success: false,
            error: PERPS_ERROR_CODES.ORDER_PRICE_POSITIVE,
          };
        }
      }

      const generatedCloids = new Set<string>();
      for (const order of orders) {
        order.c = createUnmarkedCloid(generatedCloids);
      }
      const assertCurrentPosition = async (): Promise<void> => {
        await assertScope();
        if (expectedPosition) {
          const state = await infoClient.clearinghouseState({
            user: userAddress,
            ...(dexName ? { dex: dexName } : {}),
          });
          await assertScope();
          const current = state.assetPositions.find(
            (entry) => entry.position.coin === symbol,
          );
          assertExpectedPosition(
            expectedPosition,
            current
              ? {
                  size: current.position.szi,
                  entryPrice: current.position.entryPx ?? '',
                }
              : undefined,
          );
        }
      };
      await assertCurrentPosition();
      const assertWritableScope = async (
        refreshPositiveSupport = false,
      ): Promise<void> =>
        await this.#assertNoKnownUnsupportedAccount(
          accountContext,
          operationName,
          { requireVerifiedSupport: true, refreshPositiveSupport },
        );
      const assertWritablePosition = async (
        refreshPositiveSupport = false,
      ): Promise<void> => {
        await assertWritableScope(refreshPositiveSupport);
        await assertCurrentPosition();
        if (expectedPosition) {
          // The position read can outlive a positive account-support decision.
          await assertWritableScope();
        }
      };
      const recordOutcome = (
        outcome: { answer: unknown } | { error: unknown },
      ): void =>
        this.#recordUnsupportedAccountFromExchangeOutcome(
          outcome,
          accountContext,
        );

      let cancelGuardFailure: unknown;
      const assertCanCancel = async (
        refreshPositiveSupport = false,
      ): Promise<void> => {
        try {
          await assertWritablePosition(refreshPositiveSupport);
        } catch (error) {
          cancelGuardFailure = error;
          throw error;
        }
      };
      const exchangeClient = this.#clientService.getExchangeClient(
        async () => await assertCanCancel(true),
        { beforeSign: assertCanCancel, onExchangeResult: recordOutcome },
      );
      // Restoration belongs to the same account and network, but does not use
      // the requested replacement's position precondition.
      const assertRestorationWritable = async (
        refreshPositiveSupport = false,
      ): Promise<void> => {
        try {
          await assertWritableScope(refreshPositiveSupport);
        } catch (error) {
          if (
            !(error instanceof Error) ||
            error.message !== PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE
          ) {
            throw error;
          }
          // Retry the read before restoring confirmed cancellations.
          await assertWritableScope(refreshPositiveSupport);
        }
      };
      const recoveryExchangeClient = this.#clientService.getExchangeClient(
        async () => await assertRestorationWritable(true),
        {
          beforeSign: assertRestorationWritable,
          onExchangeResult: recordOutcome,
        },
      );
      let replacementMayHaveDispatched = false;
      const replacementExchangeClient = this.#clientService.getExchangeClient(
        async () => {
          await assertWritablePosition(true);
          replacementMayHaveDispatched = true;
        },
        { beforeSign: assertWritablePosition, onExchangeResult: recordOutcome },
      );

      const rollbackRequiresBuilderFee = [
        ...restorablePositionTpslOrders,
        ...restorableStandaloneTpslOrders,
      ].some((order) => order.chargesMetamaskBuilderFee);
      const requiresBuilderFee =
        replacementChargesMetamaskBuilderFee || rollbackRequiresBuilderFee;

      // Approval and builder-context resolution both finish before the
      // pre-cancel. A failure here therefore leaves the old protection intact.
      await assertScope();
      const tradingActionContext = requiresBuilderFee
        ? await this.#ensureReadyForTrading({
            requiresBuilderFee: true,
            builderFeeApprovalFailureCode: PERPS_ERROR_CODES.TPSL_UPDATE_FAILED,
            accountContext,
          })
        : await this.#ensureReadyForTrading({
            requiresBuilderFee: false,
            accountContext,
          });
      const { builderFeeSetupContext } = tradingActionContext;
      const builderOrderContext = builderFeeSetupContext
        ? await this.#getBuilderOrderContext(builderFeeSetupContext)
        : undefined;

      const sentOrders = this.#applySubscriptionCloid(orders, generatedCloids);
      if (
        new Set(sentOrders.map((order) => order.c)).size !== sentOrders.length
      ) {
        throw new Error('Duplicate final TP/SL client order identity');
      }

      const restoreCancelledProtection = async (
        cancelledOrderIds: Set<number>,
      ): Promise<TpslProtectionRestorationOutcome> => {
        const restoredOrderIds: string[] = [];
        let success = true;
        const protectionGroups: {
          grouping: 'positionTpsl' | 'na';
          entries: RestorableTpslOrder[];
        }[] = [
          {
            grouping: 'positionTpsl',
            entries: restorablePositionTpslOrders,
          },
          {
            grouping: 'na',
            entries: restorableStandaloneTpslOrders,
          },
        ];
        for (const protection of protectionGroups) {
          const entries = protection.entries.filter((entry) =>
            cancelledOrderIds.has(entry.orderId),
          );
          if (entries.length === 0) {
            continue;
          }

          const restorationOrders = entries.map((entry) => ({
            ...entry.order,
            c: createUnmarkedCloid(generatedCloids),
          }));
          const sentRestorationOrders = this.#applySubscriptionCloid(
            restorationOrders,
            new Set(restorationOrders.map((order) => order.c)),
          );
          let statuses: unknown[];
          let restorationFailure: Error | undefined;
          try {
            // Restore the exact pre-call reduce-only intent.
            await assertScope();
            const result = await recoveryExchangeClient.order({
              orders: sentRestorationOrders,
              grouping: protection.grouping,
              ...(entries.some((entry) => entry.chargesMetamaskBuilderFee) &&
                builderOrderContext && { builder: builderOrderContext }),
            });
            statuses = result.response?.data?.statuses ?? [];
            this.#recordUnsupportedAccountFromStatuses(
              statuses,
              result,
              accountContext,
            );
          } catch (error) {
            const failure = await this.#classifyProtectionWriteError(
              error,
              accountContext,
            );
            restorationFailure = failure;
            statuses =
              this.#readOrderErrorStatuses(error) ??
              (this.#isDefinitiveOrderRejection(error)
                ? entries.map(() => ({ error: failure.message }))
                : []);
            this.#deps.debugLogger.log(
              'Protection restoration requires reconciliation',
              { symbol, error: failure.message },
            );
          }
          await assertScope();
          const outcomes = await this.#reconcileTpslOrderPlacementOutcomes({
            outcomes: statuses
              .slice(0, entries.length)
              .map((status) => this.#readTpslOrderPlacementOutcome(status)),
            orders: sentRestorationOrders,
            userAddress,
            infoClient,
            assertScope,
            symbol,
          });
          await assertScope();
          restoredOrderIds.push(
            ...outcomes.flatMap((outcome) =>
              outcome.orderId ? [outcome.orderId] : [],
            ),
          );
          if (
            outcomes.some(
              (outcome) =>
                outcome.state === 'rejected' || outcome.state === 'unknown',
            )
          ) {
            success = false;
            const signerFailure =
              restorationFailure &&
              (await this.#isSignerFailure(restorationFailure));
            await assertScope();
            if (!signerFailure) {
              this.#deps.logger.error(
                restorationFailure ??
                  new Error(PERPS_ERROR_CODES.TPSL_PROTECTION_LOST),
                this.#getErrorContext(
                  operationName,
                  {
                    symbol,
                    stage: 'restoration',
                    protectionStatus: PERPS_ERROR_CODES.TPSL_PROTECTION_LOST,
                    childOrderIds: restoredOrderIds,
                  },
                  {
                    operation: PERPS_ERROR_OPERATION.PositionManagement,
                    action: PERPS_ERROR_ACTION.PositionTpslUpdate,
                  },
                ),
              );
            }
          }
        }
        await assertScope();
        return { restoredOrderIds, success };
      };

      const createProtectionLostResult = (
        survivingOrderIds: string[],
      ): OrderResult =>
        createErrorResult(new Error(PERPS_ERROR_CODES.TPSL_PROTECTION_LOST), {
          success: false,
          childOrderIds: [...new Set(survivingOrderIds)],
        });

      // Cancel before placing for both position-bound and standalone partial
      // triggers. A place-first partial update leaves both trigger sets live
      // during the cancellation round trip and can reduce more than requested.
      await assertCurrentPosition();
      const oldCancellation = await this.#cancelOrderRequestBatch(
        exchangeClient,
        cancelRequests,
        async (error) => {
          if (cancelGuardFailure !== undefined) {
            throw await this.#classifyProtectionWriteError(
              cancelGuardFailure,
              accountContext,
            );
          }
          if (isHyperLiquidMultiSigRequiredError(error)) {
            throw await this.#classifyProtectionWriteError(
              error,
              accountContext,
            );
          }
        },
      );
      // The signer could not sign the cancel. With nothing cancelled the old
      // protection is still in place, and a clear keeps only what it could
      // not cancel, so the caller retries. A replacement that cancelled part
      // of the old protection restores it below.
      if (
        oldCancellation.signerFailure &&
        (orders.length === 0 || oldCancellation.cancelledOrderIds.length === 0)
      ) {
        this.#logRetryableSignerFailure(operationName, { symbol });
        return createErrorResult(oldCancellation.signerFailure, {
          success: false,
        });
      }

      await assertScope();

      // Clearing has no replacement batch to preserve. A partial cancellation
      // is reported so the caller can retry the same clear operation.
      if (orders.length === 0) {
        if (oldCancellation.remainingOrderIds.length > 0) {
          throw new Error(PERPS_ERROR_CODES.TPSL_UPDATE_FAILED);
        }
        this.#deps.debugLogger.log(
          'No new TP/SL orders to place - existing ones cancelled',
        );
        return {
          success: true,
          childOrderIds: [],
          // No orderId since we only cancelled orders, didn't place new ones
        };
      }

      const confirmedCancelledOldOrderIds = new Set<number>();
      if (!oldCancellation.responseComplete) {
        const requestedOrderIds = new Set(
          cancelRequests.map((request) => request.o),
        );
        let possiblyLiveOrderIds = Array.from(requestedOrderIds, String);
        try {
          const liveOrders = await this.#fetchOpenOrders({ dexName });
          possiblyLiveOrderIds = liveOrders
            .filter((order) => requestedOrderIds.has(order.oid))
            .map((order) => String(order.oid));
        } catch (error) {
          this.#deps.debugLogger.log(
            'Could not reconcile TP/SL protection after an incomplete cancel',
            {
              symbol,
              error: ensureError(
                error,
                `HyperLiquidProvider.${operationName}.reconcileProtection`,
              ).message,
            },
          );
        }
        await assertScope();
        return createProtectionLostResult(possiblyLiveOrderIds);
      }
      oldCancellation.cancelledOrderIds.forEach((orderId) =>
        confirmedCancelledOldOrderIds.add(orderId),
      );
      if (oldCancellation.remainingOrderIds.length > 0) {
        const restoration = await restoreCancelledProtection(
          confirmedCancelledOldOrderIds,
        );
        if (!restoration.success) {
          return createProtectionLostResult([
            ...oldCancellation.remainingOrderIds.map(String),
            ...restoration.restoredOrderIds,
          ]);
        }
        const survivingOrderIds = [
          ...new Set([
            ...oldCancellation.remainingOrderIds.map(String),
            ...restoration.restoredOrderIds,
          ]),
        ];
        if (oldCancellation.signerFailure) {
          this.#logRetryableSignerFailure(operationName, { symbol });
          return createErrorResult(oldCancellation.signerFailure, {
            success: false,
            childOrderIds: survivingOrderIds,
          });
        }
        const updateError = new Error(PERPS_ERROR_CODES.TPSL_UPDATE_FAILED);
        this.#deps.logger.error(
          updateError,
          this.#getErrorContext(
            operationName,
            {
              symbol: params.symbol,
              hasTakeProfit: params.takeProfitPrice !== undefined,
              hasStopLoss: params.stopLossPrice !== undefined,
            },
            {
              operation: PERPS_ERROR_OPERATION.PositionManagement,
              action: PERPS_ERROR_ACTION.PositionTpslUpdate,
            },
          ),
        );
        return createErrorResult(updateError, {
          success: false,
          childOrderIds: survivingOrderIds,
        });
      }

      let placementStatuses: unknown[];
      let placementFailure: Error | undefined;
      let responseAccepted = false;
      try {
        // Old protection may already be cancelled. A failed position read
        // belongs to recovery, which reports loss if safe restoration is
        // impossible instead of returning a pre-mutation refresh error.
        await assertCurrentPosition();
        const result = await replacementExchangeClient.order({
          orders: sentOrders,
          grouping: isPartialTpsl ? 'na' : 'positionTpsl',
          ...(replacementChargesMetamaskBuilderFee &&
            builderOrderContext && { builder: builderOrderContext }),
        });
        placementStatuses = result.response?.data?.statuses ?? [];
        this.#recordUnsupportedAccountFromStatuses(
          placementStatuses,
          result,
          accountContext,
        );
        responseAccepted = result.status === 'ok';
      } catch (error) {
        // Drop and report a rejected agent before restoration signs.
        placementFailure = await this.#classifyProtectionWriteError(
          error,
          accountContext,
        );
        await assertScope();
        const statuses = this.#readOrderErrorStatuses(error);
        if (statuses !== undefined) {
          placementStatuses = statuses;
        } else if (
          replacementMayHaveDispatched &&
          !this.#isDefinitiveOrderRejection(error)
        ) {
          // Arbitrary transport/HTTP failures do not prove non-processing.
          placementStatuses = [];
        } else {
          const restoration = await restoreCancelledProtection(
            confirmedCancelledOldOrderIds,
          );
          if (!restoration.success) {
            return createProtectionLostResult(restoration.restoredOrderIds);
          }
          return createErrorResult(placementFailure, {
            success: false,
            ...(restoration.restoredOrderIds.length > 0
              ? { childOrderIds: restoration.restoredOrderIds }
              : {}),
          });
        }
      }

      await assertScope();
      const initialPlacementOutcomes = placementStatuses
        .slice(0, orders.length)
        .map((status) => this.#readTpslOrderPlacementOutcome(status));
      const placementAccepted =
        responseAccepted &&
        placementStatuses.length === orders.length &&
        initialPlacementOutcomes.every(
          (outcome) =>
            outcome.state === 'resting' ||
            outcome.state === 'filled' ||
            outcome.state === 'waitingForTrigger',
        );

      if (placementAccepted) {
        // Only response-correlated IDs form a receipt. A waitingForTrigger
        // acknowledgement without an ID cannot be attributed from book changes.
        const childOrderIds: string[] = [];
        let identitiesValid = true;
        for (const [index, outcome] of initialPlacementOutcomes.entries()) {
          const cloid = sentOrders[index]?.c;
          let { orderId } = outcome;
          if (cloid === undefined) {
            identitiesValid = false;
            continue;
          }
          // One exact-ID lookup verifies immediate correlation. An unknown
          // index is uncertainty, not a reason to repeat the same read in a tight loop.
          await assertScope();
          try {
            const status = await infoClient.orderStatus({
              user: userAddress,
              oid: cloid,
            });
            await assertScope();
            if (status.status === 'order') {
              const row = status.order.order;
              if (
                row.coin !== symbol ||
                row.cloid?.toLowerCase() !== cloid.toLowerCase() ||
                !Number.isSafeInteger(row.oid) ||
                row.oid <= 0 ||
                (orderId !== undefined && orderId !== String(row.oid))
              ) {
                identitiesValid = false;
              } else {
                orderId = String(row.oid);
              }
            }
          } catch {
            // Read failure cannot invent an ID; stale scopes cannot return receipts.
            await assertScope();
          }
          if (orderId !== undefined) {
            childOrderIds.push(orderId);
          }
        }
        const completeReceipt =
          identitiesValid &&
          childOrderIds.length === orders.length &&
          childOrderIds.every((id) => Number(id) > 0) &&
          new Set(childOrderIds).size === childOrderIds.length;
        return {
          success: true,
          orderId: 'TP/SL orders placed',
          ...(completeReceipt ? { childOrderIds } : {}),
        };
      }

      const placementOutcomes = await this.#reconcileTpslOrderPlacementOutcomes(
        {
          outcomes: initialPlacementOutcomes,
          orders: sentOrders,
          userAddress,
          infoClient,
          assertScope,
          symbol,
        },
      );
      await assertScope();
      const restingReplacementOrderIds = placementOutcomes.flatMap((outcome) =>
        (outcome.state === 'resting' ||
          outcome.state === 'waitingForTrigger') &&
        outcome.orderId
          ? [outcome.orderId]
          : [],
      );
      const filledReplacementOrderIds = placementOutcomes.flatMap((outcome) =>
        outcome.state === 'filled' && outcome.orderId ? [outcome.orderId] : [],
      );
      const inFlightOrderIds = placementOutcomes.flatMap((outcome) =>
        outcome.state === 'unknown' && outcome.orderId ? [outcome.orderId] : [],
      );
      const hasUnresolvedWaitingTrigger = placementOutcomes.some(
        (outcome) =>
          (outcome.state === 'waitingForTrigger' ||
            outcome.state === 'unknown') &&
          outcome.orderId === undefined,
      );
      await assertScope();
      let cleanupFailure: Error | undefined;
      const remainingReplacementIds = await this.#cancelOrderRequests(
        recoveryExchangeClient,
        restingReplacementOrderIds.map((orderId) => ({
          a: assetId,
          o: Number(orderId),
        })),
        async (error) => {
          if (
            isHyperLiquidMultiSigRequiredError(error) ||
            (error instanceof Error &&
              error.message === PERPS_ERROR_CODES.EXCHANGE_MULTI_SIG_REQUIRED)
          ) {
            // Old protection has already changed. Classification must not
            // throw away this batch's still-live replacement identities.
            cleanupFailure = await this.#classifyProtectionWriteError(
              error,
              accountContext,
            );
          }
        },
      );
      await assertScope();
      const recoverableOrderIds = [
        ...filledReplacementOrderIds,
        ...inFlightOrderIds,
        ...remainingReplacementIds.map(String),
      ];
      if (cleanupFailure && recoverableOrderIds.length > 0) {
        this.#deps.logger.error(
          cleanupFailure,
          this.#getErrorContext(
            operationName,
            {
              symbol,
              stage: 'cleanup',
              protectionStatus: PERPS_ERROR_CODES.TPSL_PROTECTION_LOST,
              childOrderIds: recoverableOrderIds,
            },
            {
              operation: PERPS_ERROR_OPERATION.PositionManagement,
              action: PERPS_ERROR_ACTION.PositionTpslUpdate,
            },
          ),
        );
        return createProtectionLostResult(recoverableOrderIds);
      }
      if (hasUnresolvedWaitingTrigger) {
        return createProtectionLostResult(recoverableOrderIds);
      }
      if (recoverableOrderIds.length === 0) {
        const restoration = await restoreCancelledProtection(
          confirmedCancelledOldOrderIds,
        );
        if (!restoration.success) {
          return createProtectionLostResult(restoration.restoredOrderIds);
        }
        return createErrorResult(
          placementFailure ?? new Error(PERPS_ERROR_CODES.TPSL_UPDATE_FAILED),
          {
            success: false,
            ...(restoration.restoredOrderIds.length > 0
              ? { childOrderIds: restoration.restoredOrderIds }
              : {}),
          },
        );
      }
      // A filled replacement may have changed or closed the position, while
      // an uncancelled replacement may still protect it. Restoring the old
      // whole-position triggers in either case risks stale or duplicate
      // protection, so return those IDs for caller reconciliation instead.
      if (!isPartialTpsl) {
        return createProtectionLostResult(recoverableOrderIds);
      }
      return createErrorResult(
        new Error(PERPS_ERROR_CODES.TPSL_UPDATE_FAILED),
        {
          success: false,
          childOrderIds: recoverableOrderIds,
        },
      );
    } catch (error) {
      const mappedError = await this.#reportWriteError(
        error,
        operationName,
        {
          symbol: params.symbol,
          hasTakeProfit: params.takeProfitPrice !== undefined,
          hasStopLoss: params.stopLossPrice !== undefined,
        },
        {
          operation: PERPS_ERROR_OPERATION.PositionManagement,
          action: PERPS_ERROR_ACTION.PositionTpslUpdate,
        },
      );
      return createErrorResult(mappedError, { success: false });
    }
  }

  /**
   * Close a position
   *
   * For HIP-3 positions, this method automatically transfers freed margin
   * back to the main DEX after successfully closing the position.
   *
   * @param params - The operation parameters.
   * @returns A promise that resolves to the result.
   */
  async closePosition(params: ClosePositionParams): Promise<OrderResult> {
    try {
      this.#deps.debugLogger.log('Closing position:', params);

      // The delegated placeOrder call resolves the builder-fee policy for the
      // concrete close order after validation.
      const { accountContext } = await this.#ensureReadyForTrading({
        requiresBuilderFee: false,
      });

      // A caller snapshot is never authoritative for a reduce-only close. Use
      // the current DEX slice or its HTTP fallback, and fail closed if neither
      // answers. This keeps the size and side on one freshness contract across
      // snapshot and snapshot-less callers.
      const currentPositions = await this.#getPositionsForOperation(
        parseAssetName(params.symbol).dex ?? '',
      );
      const position = currentPositions.find(
        (pos) => pos.symbol === params.symbol,
      );

      if (
        params.position &&
        position &&
        parseFloat(position.size) !== parseFloat(params.position.size)
      ) {
        this.#deps.debugLogger.log(
          'Stale close position snapshot: using current position',
          {
            coin: params.symbol,
            snapshotSize: params.position.size,
            liveSize: position.size,
          },
        );
      }

      if (!position) {
        throw new Error(PERPS_ERROR_CODES.POSITION_NOT_FOUND);
      }

      const positionSize = parseFloat(position.size);
      const isBuy = positionSize < 0;
      const absPositionSize = Math.abs(positionSize);
      // Only an omitted (or empty) size means "close 100%". A supplied size must
      // be a positive number: silently promoting '0' or 'abc' to a full close
      // would liquidate the whole position on a caller-side formatting slip.
      // A supplied size is clamped to the live position size, because
      // HyperLiquid rejects reduce-only orders that exceed the position and the
      // caller computed its size from a snapshot that may already be too large.
      const hasRequestedSize = params.size !== undefined && params.size !== '';
      let closeSizeNumber = absPositionSize;

      if (hasRequestedSize) {
        const requestedSize = parseFloat(params.size as string);

        if (!Number.isFinite(requestedSize) || requestedSize <= 0) {
          throw new Error(PERPS_ERROR_CODES.ORDER_SIZE_POSITIVE);
        }

        closeSizeNumber = Math.min(requestedSize, absPositionSize);
      }

      const closeSize = closeSizeNumber.toString();

      // Capture position details BEFORE closing for freed margin calculation
      const totalMarginUsed = parseFloat(position.marginUsed);
      const totalPositionSize = absPositionSize;
      const closeSizeNum = closeSizeNumber;
      const isHip3Position = position.symbol.includes(':');
      const hip3Dex = isHip3Position ? position.symbol.split(':')[0] : null;

      // Calculate freed margin proportionally
      const freedMarginRatio = closeSizeNum / totalPositionSize;
      const freedMargin = totalMarginUsed * freedMarginRatio;

      // Get current price for USD/minimum validation if not provided. A full
      // close skips *that* validation because it submits the exact live size —
      // but not the price-staleness guard: calculateFinalPositionSize checks
      // priceAtCalculation against the live price for every close that supplies
      // it, using the price placeOrder fetches when none is passed here.
      let { currentPrice } = params;
      if (!currentPrice && params.size && !params.usdAmount) {
        // Partial close without USD or price: use limit price as fallback for validation
        // For limit orders, the limit price is a reasonable proxy for validation purposes
        if (params.price && params.orderType === 'limit') {
          currentPrice = parseFloat(params.price);
          this.#deps.debugLogger.log(
            'Using limit price for close position validation (limit order)',
            {
              coin: params.symbol,
              currentPrice,
            },
          );
        }
        // Note: For market orders without usdAmount/currentPrice, validation will fail
        // with "price_required" error, which is correct behavior (prevents invalid orders)
      }

      this.#deps.debugLogger.log('Position close details', {
        coin: position.symbol,
        isHip3Position,
        hip3Dex,
        totalMarginUsed,
        closedSize: closeSize,
        freedMargin: freedMargin.toFixed(2),
      });

      // True when the order closes 100% of the position: either no size was
      // provided, or the requested size covers (or was clamped to) the whole
      // position.
      const isFullClose = closeSizeNum >= absPositionSize;

      // Execute position close with consistent slippage handling
      await this.#assertNoKnownUnsupportedAccount(
        accountContext,
        'Position close',
      );
      const result = await this.#placeOrder(
        {
          symbol: params.symbol,
          isBuy,
          size: closeSize,
          orderType: params.orderType ?? 'market',
          price: params.price,
          reduceOnly: true,
          isFullClose,
          // Pass through price and slippage parameters for consistent validation
          currentPrice,
          // A close of the whole position must submit exactly the live position
          // size. Forwarding usdAmount would make placeOrder recompute the size as
          // usdAmount / currentPrice — discarding the clamp above, since usdAmount
          // is the source of truth there — and submit more than the position
          // holds, which is rejected with "Reduce only order would increase
          // position". Genuine partial closes keep usdAmount so their size stays
          // USD-accurate.
          usdAmount: isFullClose ? undefined : params.usdAmount,
          priceAtCalculation: params.priceAtCalculation,
          maxSlippageBps: params.maxSlippageBps,
        },
        0,
        false,
        accountContext,
      );

      // Return freed margin using native abstraction or programmatic transfer
      if (
        result.success &&
        isHip3Position &&
        hip3Dex &&
        !this.#useUnifiedAccount
      ) {
        this.#deps.debugLogger.log(
          'Position closed successfully, initiating manual auto-transfer back',
        );

        // Non-blocking: Transfer freed margin back to main DEX
        await this.#autoTransferBackAfterClose({
          accountContext,
          sourceDex: hip3Dex,
          freedMargin,
        });
      } else if (
        result.success &&
        isHip3Position &&
        hip3Dex &&
        this.#useUnifiedAccount
      ) {
        this.#deps.debugLogger.log(
          'Position closed - Unified Account will auto-return freed margin',
          {
            coin: params.symbol,
            dex: hip3Dex,
            note: 'HyperLiquid handles return automatically',
          },
        );
      }

      return result;
    } catch (error) {
      // Setup failures are returned for the service boundary to report. The
      // result is still normalized so the raw message never crosses it.
      const safeError = ensureError(error, 'HyperLiquidProvider.closePosition');
      this.#deps.debugLogger.log('[closePosition] Close failed', {
        error: safeError.message,
        coin: params.symbol,
        orderType: params.orderType,
      });
      return createErrorResult(safeError, { success: false });
    }
  }

  /**
   * Update margin for an existing position (add or remove)
   *
   * @param params - Margin adjustment parameters
   * @param params.symbol - Asset symbol (e.g., 'BTC', 'ETH')
   * @param params.amount - Amount to adjust as string (positive = add, negative = remove)
   * @param params.providerId - Optional provider identifier (ignored, always uses HyperLiquid)
   * @returns Promise resolving to margin adjustment result
   *
   * Note: HyperLiquid uses micro-units (multiply by 1e6) for the ntli parameter.
   * The SDK's updateIsolatedMargin requires:
   * - asset: Asset ID (number)
   * - isBuy: Position direction (true for long, false for short)
   * - ntli: Amount in micro-units (amount * 1e6)
   */
  async updateMargin(params: UpdateMarginParams): Promise<MarginResult> {
    let accountContext: AccountSupportContext | undefined;
    try {
      this.#deps.debugLogger.log('Updating position margin:', params);

      const { symbol, amount } = params;

      // Ensure provider is ready
      await this.#ensureReady();
      accountContext = await this.#assertAccountSupported();

      // Use the target DEX's current slice or one targeted HTTP read before
      // deriving the position side.
      const positions = await this.#getPositionsForOperation(
        parseAssetName(symbol).dex ?? '',
      );
      const position = positions.find((pos) => pos.symbol === symbol);

      if (!position) {
        throw new Error(PERPS_ERROR_CODES.POSITION_NOT_FOUND);
      }

      // Determine position direction
      const isBuy = parseFloat(position.size) > 0; // true for long, false for short

      // Get asset ID for the symbol
      const assetId = await this.#getAssetIdWithRepair({
        symbol,
        dexName: parseAssetName(symbol).dex,
      });

      // Convert amount to micro-units (HyperLiquid SDK requirement)
      const amountFloat = parseFloat(amount);
      const ntli = Math.floor(amountFloat * 1e6);

      this.#deps.debugLogger.log('Margin adjustment details', {
        symbol,
        assetId,
        isBuy,
        amount: amountFloat,
        ntli,
      });

      // Guard: confirm spendableBalance can cover margin addition.
      // spendableBalance is already mode-aware (includes free spot in Unified,
      // excludes it in Standard), so no extra spot fetch needed.
      if (amountFloat > 0) {
        const accountState = await this.getAccountState();
        const spendable = parseFloat(accountState.spendableBalance);

        if (spendable < amountFloat) {
          throw new Error(
            `Insufficient balance for margin addition: need ${amountFloat}, available ${spendable.toFixed(2)}`,
          );
        }
      }

      // Call SDK to update isolated margin
      await this.#assertNoKnownUnsupportedAccount(
        accountContext,
        'Margin update',
      );
      const exchangeClient = this.#getAccountGuardedExchangeClient(
        accountContext,
        'Margin update dispatch',
      );
      const result = await exchangeClient.updateIsolatedMargin({
        asset: assetId,
        isBuy,
        ntli,
      });

      this.#deps.debugLogger.log('Margin update result:', result);

      if (result.status !== 'ok') {
        throw new Error(`Margin adjustment failed: ${JSON.stringify(result)}`);
      }

      return {
        success: true,
      };
    } catch (error) {
      if (accountContext) {
        this.#recordUnsupportedAccountFromError(error, accountContext);
      }
      const mappedError = await this.#reportWriteError(
        error,
        'updateMargin',
        {
          symbol: params.symbol,
          amount: params.amount,
        },
        {
          operation: PERPS_ERROR_OPERATION.PositionManagement,
          action: PERPS_ERROR_ACTION.UpdateMargin,
        },
      );
      return createErrorResult(mappedError, { success: false });
    }
  }

  /**
   * Get validated DEXs for standalone mode using a standalone InfoClient.
   * Similar to getValidatedDexs() but doesn't require full initialization.
   * Reuses cachedValidatedDexs to avoid redundant perpDexs() calls.
   *
   * @returns A promise that resolves to the result.
   */
  async #getStandaloneValidatedDexs(): Promise<(string | null)[]> {
    // Return cached result if available (unified state)
    if (this.#dexDiscoveryCache.state?.validated) {
      return this.#dexDiscoveryCache.state.validated;
    }

    // Kill switch: HIP-3 disabled, return main DEX only
    if (!this.#hip3Enabled) {
      const state = this.#dexDiscoveryCache.update([null]);
      return state.validated;
    }

    // Fetch available DEXs via standalone client
    const standaloneInfoClient = createStandaloneInfoClient({
      isTestnet: this.#clientService.isTestnetMode(),
    });
    const allDexs = await standaloneInfoClient.perpDexs();
    if (!Array.isArray(allDexs)) {
      throw new Error('Hyperliquid returned an invalid DEX list');
    }

    // Atomically update unified state (raw + validated + timestamp).
    // buildAssetMapping uses state.raw for perpDexIndex computation.
    const state = this.#dexDiscoveryCache.update(allDexs);
    return state.validated;
  }

  /**
   * Fetch a complete standalone user-data bundle.
   *
   * Each DEX clearinghouse response is shared by position and account-state
   * mapping. Any required request failure rejects the entire bundle.
   *
   * @param params - User and captured controller identity.
   * @returns The complete user-data snapshot.
   */
  async getUserDataSnapshot(
    params: GetUserDataSnapshotParams,
  ): Promise<PerpsUserDataSnapshot> {
    const { identity, userAddress } = params;
    const network = this.#clientService.isTestnetMode() ? 'testnet' : 'mainnet';
    const snapshotStartedAt = this.#deps.performance.now();
    const measure = async <Result>(
      stage: string,
      request: () => Promise<Result>,
      dex?: string | null,
    ): Promise<Result> => {
      const startedAt = this.#deps.performance.now();
      const dexDetail = dex === undefined ? {} : { dex: dex ?? 'main' };
      try {
        const result = await request();
        this.#deps.debugLogger.log('[PerpsUserSnapshot]', {
          stage,
          durationMs: Math.round(this.#deps.performance.now() - startedAt),
          success: true,
          ...dexDetail,
        });
        return result;
      } catch (error) {
        this.#deps.debugLogger.log('[PerpsUserSnapshot]', {
          stage,
          durationMs: Math.round(this.#deps.performance.now() - startedAt),
          success: false,
          ...dexDetail,
        });
        throw error;
      }
    };

    if (identity.provider !== 'hyperliquid' || identity.network !== network) {
      throw new Error('User data snapshot identity does not match provider');
    }

    const requestedDexes = identity.dexes;
    const canonicalDexes = canonicalizeHyperLiquidDexes(requestedDexes);
    const hasValidDexIdentity =
      requestedDexes.length > 0 &&
      new Set(requestedDexes).size === requestedDexes.length &&
      requestedDexes.every(
        (dex) => dex === 'main' || /^[a-z0-9][a-z0-9-]*$/u.test(dex),
      ) &&
      requestedDexes.length === canonicalDexes.length &&
      requestedDexes.every((dex, index) => dex === canonicalDexes[index]);
    if (!hasValidDexIdentity) {
      throw new Error('User data snapshot DEX identity is invalid');
    }
    const dexs = requestedDexes.map((dex) => (dex === 'main' ? null : dex));
    const standaloneInfoClient = createStandaloneInfoClient({
      isTestnet: network === 'testnet',
    });
    const buildUserParams = (
      dex: string | null,
    ): { user: string; dex?: string } => ({
      user: userAddress,
      ...(dex ? { dex } : {}),
    });

    const [clearinghouseStates, openOrdersByDex, spotState, abstractionMode] =
      await Promise.all([
        Promise.all(
          dexs.map((dex) =>
            measure(
              'clearinghouse_state',
              () =>
                standaloneInfoClient.clearinghouseState(buildUserParams(dex)),
              dex,
            ),
          ),
        ),
        Promise.all(
          dexs.map((dex) =>
            measure(
              'frontend_open_orders',
              () =>
                standaloneInfoClient.frontendOpenOrders(buildUserParams(dex)),
              dex,
            ),
          ),
        ),
        measure('spot_clearinghouse_state', () =>
          standaloneInfoClient.spotClearinghouseState({ user: userAddress }),
        ),
        measure('user_abstraction', () =>
          standaloneInfoClient.userAbstraction({ user: userAddress }),
        ),
      ]);

    const rawOrders = openOrdersByDex.flat();
    const childOrderIds = collectChildOrderIds(rawOrders);
    const ordersBySymbol = groupOrdersBySymbol(rawOrders);
    const positions = clearinghouseStates.flatMap((state) =>
      state.assetPositions
        .filter(({ position }) => position.szi !== '0')
        .map((assetPosition) => {
          const position = adaptPositionFromSDK(
            assetPosition,
            state.crossMarginSummary,
          );
          const {
            takeProfitOrders,
            stopLossOrders,
            takeProfitPrice,
            stopLossPrice,
          } = collectPositionTriggerOrders({
            orders: ordersBySymbol.get(position.symbol) ?? [],
            position,
            childOrderIds,
          });
          return {
            ...position,
            takeProfitCount: takeProfitOrders.length,
            stopLossCount: stopLossOrders.length,
            takeProfitOrders,
            stopLossOrders,
            ...(takeProfitPrice && { takeProfitPrice }),
            ...(stopLossPrice && { stopLossPrice }),
          };
        }),
    );
    const positionsBySymbol = new Map(
      positions.map((position) => [position.symbol, position]),
    );
    const orders = rawOrders.map((order) =>
      adaptOrderFromSDK(order, positionsBySymbol.get(order.coin)),
    );
    const dexAccountStates = clearinghouseStates.map((state) =>
      adaptAccountStateFromSDK(state),
    );
    const accountState = addSpotBalanceToAccountState(
      aggregateAccountStates(dexAccountStates),
      spotState,
      {
        foldIntoCollateral: hyperLiquidModeFoldsSpot(abstractionMode),
        abstractionMode,
      },
    );

    accountState.subAccountBreakdown = Object.fromEntries(
      dexAccountStates.map((dexAccountState, index) => {
        return [
          dexs[index] ?? '',
          {
            spendableBalance: dexAccountState.spendableBalance,
            withdrawableBalance: dexAccountState.withdrawableBalance,
            totalBalance: dexAccountState.totalBalance,
          },
        ];
      }),
    );

    const snapshot = {
      positions,
      orders,
      accountState,
      identity: {
        ...identity,
        address: userAddress,
      },
    };
    this.#deps.debugLogger.log('[PerpsUserSnapshot]', {
      stage: 'complete',
      durationMs: Math.round(this.#deps.performance.now() - snapshotStartedAt),
      success: true,
      dexCount: dexs.length,
    });
    return snapshot;
  }

  /**
   * Read positions without mixing sources whose relative recency is unknown.
   *
   * A symbol-specific caller can use its current-connection DEX slice directly.
   * The current-epoch slice wins before any REST request because it is the
   * provider's live subscription source for that exact DEX. A caller may opt
   * into one targeted REST revalidation when a required symbol is absent, which
   * covers the post-fill window before the next WebSocket position update. If
   * the target DEX has not published, the caller uses REST instead of a stale
   * aggregate.
   *
   * A whole-list caller uses one shallow-copied WebSocket snapshot only when
   * every configured DEX is current. Otherwise it falls back to REST. No path
   * mixes sources of unknown relative recency. WebSocket positions include
   * TP/SL decoration; REST positions do not.
   *
   * @param targetDex - DEX for a single-symbol lookup, or undefined for a full
   * position list.
   * @param options - Optional lookup behavior for a symbol-specific operation.
   * @param options.revalidateMissingSymbol - Query the target DEX over REST when
   * its current WebSocket slice does not contain this symbol.
   * @returns Positions from one provenance-safe cache/REST path.
   */
  async #getPositionsForOperation(
    targetDex?: string,
    options: { revalidateMissingSymbol?: string } = {},
  ): Promise<Position[]> {
    const userAddress = await this.#walletService.getUserAddressWithDefault();
    if (targetDex !== undefined) {
      const targetPositions =
        this.#subscriptionService.getCachedPositionsForDex(
          targetDex,
          userAddress,
        );
      if (targetPositions === null) {
        this.#deps.debugLogger.log(
          'Target DEX position cache unavailable: fetching REST positions',
          { dex: targetDex || 'main' },
        );
      } else {
        const { revalidateMissingSymbol } = options;
        const shouldRevalidate =
          revalidateMissingSymbol !== undefined &&
          targetPositions.find(
            (position) => position.symbol === revalidateMissingSymbol,
          ) === undefined;
        if (shouldRevalidate) {
          this.#deps.debugLogger.log(
            'Target symbol missing from position cache: revalidating REST positions',
            {
              dex: targetDex || 'main',
              symbol: revalidateMissingSymbol,
            },
          );
        } else {
          return [...targetPositions];
        }
      }

      const { answered, positions } = await this.#queryDexPositions(
        targetDex || null,
        userAddress,
      );
      if (!answered) {
        throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE);
      }
      return positions;
    }

    const cachedPositions =
      this.#subscriptionService.getFreshPositionsForAllDexs(false, userAddress);
    if (cachedPositions !== null) {
      return cachedPositions;
    }

    this.#deps.debugLogger.log(
      'Position caches incomplete: fetching full REST positions',
    );
    return this.#queryAllDexPositionsStrict(userAddress);
  }

  /**
   * Query every enabled DEX over HTTP and reject a partial snapshot.
   *
   * A batch action cannot treat the successful subset as complete: doing so
   * could close one DEX and report success while another live position was
   * never checked.
   *
   * @param userAddress - Wallet whose positions are needed.
   * @returns A complete position list across all enabled DEXs.
   * @throws `PROVIDER_NOT_AVAILABLE` when any expected DEX fails.
   */
  async #queryAllDexPositionsStrict(userAddress: Hex): Promise<Position[]> {
    await this.#ensureClientsInitialized();
    const infoClient = this.#clientService.getInfoClient({ useHttp: true });
    const enabledDexs = await this.#getValidatedDexsStrict();

    return await this.#fetchPositionContext(
      infoClient,
      userAddress,
      enabledDexs,
    );
  }

  /**
   * Read a complete position snapshot without fetching TP/SL orders.
   *
   * @param infoClient - Already initialized Hyperliquid info client.
   * @param userAddress - Account whose positions are needed.
   * @param enabledDexs - Verified DEX list for this read.
   * @returns Positions from all requested DEXs.
   */
  async #fetchPositionContext(
    infoClient: ReturnType<HyperLiquidClientService['getInfoClient']>,
    userAddress: string,
    enabledDexs: (string | null)[],
  ): Promise<Position[]> {
    const { results, failedDexs } = await this.#queryUserDataAcrossDexs(
      { user: userAddress },
      (userParam) => infoClient.clearinghouseState(userParam),
      enabledDexs,
    );

    if (failedDexs.length > 0) {
      this.#deps.debugLogger.log(
        'Complete REST position snapshot unavailable',
        {
          failedDexs: failedDexs.map(
            ({ dex, error }) => `${dex ?? 'main'}:${error.message}`,
          ),
        },
      );
      throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE, {
        cause: failedDexs[0].error,
      });
    }

    if (results.some(({ data }) => !Array.isArray(data.assetPositions))) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE);
    }

    return results.flatMap(({ data }) =>
      data.assetPositions
        .filter((assetPos) => assetPos.position.szi !== '0')
        .map((assetPos) =>
          adaptPositionFromSDK(assetPos, data.crossMarginSummary),
        ),
    );
  }

  /**
   * Query one DEX's positions directly, preserving whether that DEX answered.
   *
   * Symbol operations need to distinguish a confirmed flat position from
   * an unavailable read, even when another DEX cannot be reached.
   *
   * TP/SL enrichment is skipped because callers only read size, side, and margin.
   *
   * @param dexName - DEX identifier, or null for the main DEX.
   * @param scopedAddress - Wallet already resolved by the caller, if supplied.
   * @returns Whether the DEX answered, and the positions it reported.
   */
  async #queryDexPositions(
    dexName: string | null,
    scopedAddress?: Hex,
  ): Promise<{ answered: boolean; positions: Position[] }> {
    try {
      await this.#ensureClientsInitialized();
      const infoClient = this.#clientService.getInfoClient({ useHttp: true });
      const userAddress =
        scopedAddress ??
        (await this.#walletService.getUserAddressWithDefault());
      const state = await infoClient.clearinghouseState(
        dexName ? { user: userAddress, dex: dexName } : { user: userAddress },
      );
      if (!Array.isArray(state.assetPositions)) {
        throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE);
      }
      const positions = state.assetPositions
        .filter((assetPos) => assetPos.position.szi !== '0')
        .map((assetPos) =>
          adaptPositionFromSDK(assetPos, state.crossMarginSummary),
        );

      this.#deps.debugLogger.log('Target DEX position query answered', {
        dex: dexName ?? 'main',
        count: positions.length,
      });

      return { answered: true, positions };
    } catch (error) {
      const safeError = ensureError(
        error,
        'HyperLiquidProvider.queryDexPositions',
      );
      this.#deps.debugLogger.log('Target DEX position query failed', {
        dex: dexName ?? 'main',
        error: safeError.message,
      });

      return { answered: false, positions: [] };
    }
  }

  /**
   * Get current positions with TP/SL prices
   *
   * Note on TP/SL orders:
   * - normalTpsl: TP/SL tied to parent order, only placed after parent fills
   * - positionTpsl: TP/SL tied to position, placed immediately
   *
   * This means TP/SL prices may not appear immediately after placing an order
   * with TP/SL. They will only show up once the parent order is filled and
   * the child TP/SL orders are actually placed on the order book.
   *
   * @param params - The operation parameters.
   * @returns A promise that resolves to the result.
   */
  async getPositions(params?: GetPositionsParams): Promise<Position[]> {
    try {
      // Path 0: Standalone mode for lightweight position queries
      // Creates a standalone InfoClient without requiring full initialization
      // No wallet, WebSocket, or account setup needed - just HTTP API call
      // Use for discovery use cases like showing positions on token details page
      if (params?.standalone && params.userAddress) {
        const { userAddress } = params;
        this.#deps.debugLogger.log(
          'HyperLiquidProvider: Getting positions in standalone mode',
          { userAddress },
        );

        const standaloneInfoClient = createStandaloneInfoClient({
          isTestnet: this.#clientService.isTestnetMode(),
        });
        const dexs = await this.#getStandaloneValidatedDexs();
        const { results, failedDexs } =
          await queryStandaloneClearinghouseStates(
            standaloneInfoClient,
            userAddress,
            dexs,
          );

        if (failedDexs.length > 0) {
          throw failedDexs[0].error;
        }

        // Combine and filter positions from all DEXs
        // Skip TP/SL lookup (would require additional API call)
        const positions = results.flatMap(({ data: state }) =>
          state.assetPositions
            .filter((assetPos) => assetPos.position.szi !== '0')
            .map((assetPos) =>
              adaptPositionFromSDK(assetPos, state.crossMarginSummary),
            ),
        );

        this.#deps.debugLogger.log(
          'HyperLiquidProvider: standalone positions fetched',
          { count: positions.length },
        );

        return positions;
      }

      const userAddress = await this.#walletService.getUserAddressWithDefault(
        params?.accountId,
      );
      if (params?.includeProtection === false) {
        const positions = params.skipCache
          ? null
          : this.#subscriptionService.getFreshPositionsForAllDexs(
              false,
              userAddress,
            );
        if (positions !== null) {
          return positions;
        }
        await this.#ensureClientsInitialized();
        const infoClient = this.#clientService.getInfoClient({ useHttp: true });
        const dexs = await this.#getValidatedDexsStrict();
        return await this.#fetchPositionContext(infoClient, userAddress, dexs);
      }

      if (!params?.skipCache && params?.accountId === undefined) {
        const cachedPositions =
          this.#subscriptionService.getFreshPositionsForAllDexs(
            true,
            userAddress,
          );
        if (cachedPositions !== null) {
          return cachedPositions;
        }
      }

      // Fallback to API call
      this.#deps.debugLogger.log(
        'Fetching positions via API',
        params?.skipCache ? '(skipCache requested)' : '(cache not initialized)',
      );

      // Read-only operation: only need client initialization
      await this.#ensureClientsInitialized();
      this.#clientService.ensureInitialized();

      const infoClient = this.#clientService.getInfoClient();
      const dexs = await this.#getValidatedDexsStrict();
      const { results: stateResults, failedDexs: failedStateDexs } =
        await this.#queryUserDataAcrossDexs(
          { user: userAddress },
          (userParam) => infoClient.clearinghouseState(userParam),
          dexs,
        );
      if (failedStateDexs.length > 0) {
        if (params?.throwOnUnavailable) {
          throw new Error(
            `Position discovery failed: ${failedStateDexs
              .map(({ dex, error }) => `${dex ?? 'main'}: ${error.message}`)
              .join('; ')}`,
            { cause: failedStateDexs[0].error },
          );
        }
        throw failedStateDexs[0].error;
      }

      // A flat DEX has no positions whose protection needs enriching.
      const positionDexs = stateResults
        .filter(({ data }) =>
          data.assetPositions.some((entry) => entry.position.szi !== '0'),
        )
        .map(({ dex }) => dex ?? null);
      const { results: orderResults, failedDexs: failedOrderDexs } =
        await this.#queryUserDataAcrossDexs(
          { user: userAddress },
          (userParam) => infoClient.frontendOpenOrders(userParam),
          positionDexs,
        );
      if (failedOrderDexs.length > 0) {
        throw failedOrderDexs[0].error;
      }

      // Combine all orders from all DEXs for TP/SL lookup
      const allOrders = orderResults.flatMap((result) => result.data);

      // TP/SL children of pending parent orders are listed at the top level too;
      // they belong to that order, not to a position.
      const allOrdersChildIds = collectChildOrderIds(allOrders);

      // Grouped once here rather than rescanned per position, mirroring the
      // positionsBySymbol map on the WebSocket path.
      const ordersBySymbol = groupOrdersBySymbol(allOrders);

      this.#deps.debugLogger.log('Frontend open orders (all DEXs):', {
        count: allOrders.length,
        orders: allOrders.map((ord) => ({
          coin: ord.coin,
          oid: ord.oid,
          orderType: ord.orderType,
          reduceOnly: ord.reduceOnly,
          isTrigger: ord.isTrigger,
          triggerPx: ord.triggerPx,
          isPositionTpsl: ord.isPositionTpsl,
          side: ord.side,
          sz: ord.sz,
        })),
      });

      // Combine and process positions from all DEXs
      const allPositions = stateResults.flatMap((result) =>
        result.data.assetPositions
          .filter((assetPos) => assetPos.position.szi !== '0')
          .map((assetPos) => {
            const position = adaptPositionFromSDK(
              assetPos,
              result.data.crossMarginSummary,
            );

            // Find TP/SL orders for this position
            // First check direct trigger orders (raw SDK uses 'coin', adapted position uses 'symbol')
            // Only match position-bound TP/SL orders when UsePositionBoundTpsl is enabled,
            // to avoid picking up normalTpsl children from pending limit orders
            const positionOrders = allOrders.filter(
              (order) =>
                order.coin === position.symbol &&
                order.isTrigger &&
                order.reduceOnly &&
                order.isPositionTpsl ===
                  Boolean(TP_SL_CONFIG.UsePositionBoundTpsl),
            );

            // Also check for parent orders that might have TP/SL children
            const parentOrdersWithChildren = allOrders.filter(
              (order) =>
                order.coin === position.symbol &&
                order.children &&
                order.children.length > 0,
            );

            // Look for TP and SL trigger orders
            let takeProfitPrice: string | undefined;
            let stopLossPrice: string | undefined;

            // Trigger orders attached to this position: position-bound TP/SL plus
            // standalone ('na' grouping) partial TP/SL. A pending order's
            // normalTpsl children are excluded — they are also listed at the top
            // level, but they protect that order, not this position (same rule as
            // the positionOrders filter above).
            const { takeProfitOrders, stopLossOrders } =
              collectPositionTriggerOrders({
                orders: ordersBySymbol.get(position.symbol) ?? [],
                position,
                childOrderIds: allOrdersChildIds,
              });

            // Check direct trigger orders
            positionOrders.forEach((order) => {
              // Frontend orders have explicit orderType field
              if (
                order.orderType === 'Take Profit Market' ||
                order.orderType === 'Take Profit Limit'
              ) {
                takeProfitPrice = order.triggerPx;
                this.#deps.debugLogger.log(
                  `Found TP order for ${position.symbol}:`,
                  {
                    triggerPrice: order.triggerPx,
                    orderId: order.oid,
                    orderType: order.orderType,
                    isPositionTpsl: order.isPositionTpsl,
                  },
                );
              } else if (
                order.orderType === 'Stop Market' ||
                order.orderType === 'Stop Limit'
              ) {
                stopLossPrice = order.triggerPx;
                this.#deps.debugLogger.log(
                  `Found SL order for ${position.symbol}:`,
                  {
                    triggerPrice: order.triggerPx,
                    orderId: order.oid,
                    orderType: order.orderType,
                    isPositionTpsl: order.isPositionTpsl,
                  },
                );
              }
            });

            // Check child orders (for normalTpsl grouping)
            parentOrdersWithChildren.forEach((parentOrder) => {
              this.#deps.debugLogger.log(
                `Parent order with children for ${position.symbol}:`,
                {
                  parentOid: parentOrder.oid,
                  childrenCount: parentOrder.children.length,
                },
              );

              parentOrder.children.forEach((childOrder) => {
                if (childOrder.isTrigger && childOrder.reduceOnly) {
                  if (
                    childOrder.orderType === 'Take Profit Market' ||
                    childOrder.orderType === 'Take Profit Limit'
                  ) {
                    takeProfitPrice = childOrder.triggerPx;
                    this.#deps.debugLogger.log(
                      `Found TP child order for ${position.symbol}:`,
                      {
                        triggerPrice: childOrder.triggerPx,
                        orderId: childOrder.oid,
                        orderType: childOrder.orderType,
                      },
                    );
                  } else if (
                    childOrder.orderType === 'Stop Market' ||
                    childOrder.orderType === 'Stop Limit'
                  ) {
                    stopLossPrice = childOrder.triggerPx;
                    this.#deps.debugLogger.log(
                      `Found SL child order for ${position.symbol}:`,
                      {
                        triggerPrice: childOrder.triggerPx,
                        orderId: childOrder.oid,
                        orderType: childOrder.orderType,
                      },
                    );
                  }
                }
              });
            });

            return {
              ...position,
              takeProfitPrice: resolvePositionTriggerSummaryPrice({
                triggerOrders: takeProfitOrders,
                scannedPrice: takeProfitPrice,
              }),
              stopLossPrice: resolvePositionTriggerSummaryPrice({
                triggerOrders: stopLossOrders,
                scannedPrice: stopLossPrice,
              }),
              takeProfitCount: takeProfitOrders.length,
              stopLossCount: stopLossOrders.length,
              takeProfitOrders,
              stopLossOrders,
            };
          }),
      );

      return allPositions;
    } catch (error) {
      if (
        params?.throwOnUnavailable ||
        (error instanceof Error &&
          error.message === PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE)
      ) {
        throw error;
      }
      this.#deps.debugLogger.log('Error getting positions:', error);
      throw new Error(PERPS_ERROR_CODES.POSITIONS_FAILED, { cause: error });
    }
  }

  /**
   * Get historical user fills (trade executions)
   *
   * @param params - The operation parameters.
   * @param options - Optional cache-control modifiers for this read.
   * @returns A promise that resolves to the result.
   */
  async getOrderFills(
    params?: GetOrderFillsParams,
    options?: PerpsReadOptions,
  ): Promise<OrderFill[]> {
    try {
      this.#deps.debugLogger.log(
        'Getting user fills via HyperLiquid SDK:',
        params,
      );

      // Read-only operation: only need client initialization
      await this.#ensureClientsInitialized();
      this.#clientService.ensureInitialized();

      const infoClient = this.#clientService.getInfoClient();
      const userAddress = await this.#walletService.getUserAddressWithDefault(
        params?.accountId,
      );

      // Use userFillsByTime when startTime is provided for time-filtered queries,
      // otherwise use userFills for backward compatibility
      const rawFills = params?.startTime
        ? await infoClient.userFillsByTime({
            user: userAddress,
            startTime: params.startTime,
            endTime: params.endTime,
            aggregateByTime: params?.aggregateByTime ?? false,
          })
        : await infoClient.userFills({
            user: userAddress,
            aggregateByTime: params?.aggregateByTime ?? false,
          });

      this.#deps.debugLogger.log('User fills received:', {
        count: rawFills?.length ?? 0,
      });

      // Start fetching historical orders in parallel with fill transformation.
      // The fills API does not return order type, so we cross-reference
      // with historical orders to enable TP/SL pill rendering in activity.
      // Routed through the client-service coalesce so the enrichment sidecar
      // rides the same cache as an explicit getOrders call, preventing a
      // second REST fire under rapid market switching.
      const historicalOrdersPromise = this.#clientService
        .fetchHistoricalOrders(userAddress, {
          forceRefresh: options?.forceRefresh,
        })
        .catch((enrichError: unknown) => {
          this.#deps.debugLogger.log(
            'Warning: failed to enrich fills with order types:',
            enrichError,
          );
          return null;
        });

      // Transform HyperLiquid fills to abstract OrderFill type
      const fills = (rawFills || []).reduce((acc: OrderFill[], fill) => {
        // Perps only, no Spots
        if (!['Buy', 'Sell'].includes(fill.dir)) {
          const fillId = buildHyperLiquidFillId(fill);
          acc.push({
            orderId: fill.oid?.toString() || '',
            // Two partial fills of one order can share oid, time, sz and px,
            // so the execution id is the only field that tells them apart
            // downstream. Omitted when a non-conforming payload lacks tid.
            ...(fillId === undefined ? {} : { fillId }),
            symbol: fill.coin,
            side: fill.side === 'A' ? 'sell' : 'buy',
            startPosition: fill.startPosition,
            size: fill.sz,
            price: fill.px,
            fee: fill.fee,
            feeToken: fill.feeToken,
            timestamp: fill.time,
            pnl: fill.closedPnl,
            direction: fill.dir,
            success: true,
            liquidation: fill.liquidation
              ? {
                  liquidatedUser: fill.liquidation.liquidatedUser,
                  markPx: fill.liquidation.markPx,
                  method: fill.liquidation.method,
                }
              : undefined,
          });
        }

        return acc;
      }, []);

      // Enrich fills with detailedOrderType from historical orders
      // Wrapped in its own try/catch so a malformed order never discards fetched fills
      try {
        const rawOrders = await historicalOrdersPromise;
        if (rawOrders) {
          const orderTypeByOid = new Map<string, string>();
          for (const rawOrder of rawOrders) {
            const oid = rawOrder.order?.oid?.toString();
            if (oid && rawOrder.order?.orderType && !orderTypeByOid.has(oid)) {
              orderTypeByOid.set(oid, rawOrder.order.orderType);
            }
          }
          for (const fill of fills) {
            const orderType = orderTypeByOid.get(fill.orderId);
            if (orderType) {
              fill.detailedOrderType = orderType;
            }
          }
        }
      } catch (enrichError) {
        this.#deps.debugLogger.log(
          'Error enriching fills with order types:',
          enrichError,
        );
      }

      return fills;
    } catch (error) {
      this.#deps.debugLogger.log('Error getting user fills:', error);
      if (params?.throwOnUnavailable) {
        throw createHistoryReadError(error);
      }
      return [];
    }
  }

  /**
   * Get historical orders (order lifecycle)
   *
   * @param params - The operation parameters.
   * @param options - Optional cache-control modifiers for this read.
   * @returns A promise that resolves to the result.
   */
  async getOrders(
    params?: GetOrdersParams,
    options?: PerpsReadOptions,
  ): Promise<Order[]> {
    try {
      this.#deps.debugLogger.log(
        'Getting user orders via HyperLiquid SDK:',
        params,
      );

      // Read-only operation: only need client initialization
      await this.#ensureClientsInitialized();
      this.#clientService.ensureInitialized();

      const userAddress = await this.#walletService.getUserAddressWithDefault(
        params?.accountId,
      );

      const rawOrders = await this.#clientService.fetchHistoricalOrders(
        userAddress,
        { forceRefresh: options?.forceRefresh },
      );

      this.#deps.debugLogger.log('User orders received:', {
        count: rawOrders?.length ?? 0,
      });

      // Transform HyperLiquid orders to abstract Order type
      const orders: Order[] = (rawOrders || []).map((rawOrder) => {
        const { order, status, statusTimestamp } = rawOrder;

        // Statuses newer than the SDK types stay visible as queued.
        const normalizedStatus: Order['status'] = hasProperty(
          HISTORICAL_ORDER_STATUS_BY_SDK_STATUS,
          status,
        )
          ? HISTORICAL_ORDER_STATUS_BY_SDK_STATUS[status]
          : 'queued';

        const adaptedOrder = adaptOrderFromSDK(order, undefined);
        // limitPx is also populated as a slippage cap for market orders, so the
        // exchange's detailed type is the reliable execution-mode source.
        const historicalOrderType = hasProperty(
          HISTORICAL_ORDER_TYPE_BY_DETAILED_TYPE,
          order.orderType,
        )
          ? HISTORICAL_ORDER_TYPE_BY_DETAILED_TYPE[order.orderType]
          : 'market';

        return {
          ...adaptedOrder,
          orderType: historicalOrderType,
          remainingSize: parseFloat(order.sz).toString(),
          status: normalizedStatus,
          timestamp: statusTimestamp,
          lastUpdated: statusTimestamp,
        };
      });

      return orders;
    } catch (error) {
      this.#deps.debugLogger.log('Error getting user orders:', error);
      throw new Error(PERPS_ERROR_CODES.ORDERS_FAILED, { cause: error });
    }
  }

  /**
   * Rebuild Scale cancellation handles from the group identity persisted on
   * open venue orders.
   *
   * @param orders - Current normalized open orders.
   */
  #restoreScaleOrderGroups(orders: Order[]): void {
    const recovered = new Map<string, ScaleOrderGroup>();
    for (const order of orders) {
      if (!order.strategyGroupId) {
        continue;
      }
      const group = recovered.get(order.strategyGroupId) ?? {
        symbol: order.symbol,
        orderIds: [],
        clientOrderIds: [],
      };
      group.orderIds.push(order.orderId);
      recovered.set(order.strategyGroupId, group);
    }

    for (const [groupId, group] of recovered) {
      if (this.#cancelledScaleOrderGroups.has(groupId)) {
        continue;
      }
      const existingGroup = this.#scaleOrderGroups.get(groupId);
      if (!existingGroup) {
        this.#scaleOrderGroups.set(groupId, group);
        continue;
      }
      if (existingGroup.symbol === group.symbol) {
        existingGroup.orderIds = [
          ...new Set([...existingGroup.orderIds, ...group.orderIds]),
        ];
      } else {
        this.#deps.debugLogger.log(
          'Scale group symbol mismatch during recovery',
          {
            groupId,
            existingSymbol: existingGroup.symbol,
            recoveredSymbol: group.symbol,
          },
        );
      }
    }
  }

  /**
   * Get currently open orders (real-time status)
   * Uses frontendOpenOrders API to get only currently active orders
   * Aggregates orders from all enabled DEXs (main + HIP-3)
   *
   * @param params - The operation parameters.
   * @returns A promise that resolves to the result.
   */
  async getOpenOrders(params?: GetOrdersParams): Promise<Order[]> {
    const strict = params?.throwOnUnavailable === true;
    const generation = this.#lifecycleGeneration;
    try {
      // Path 0: Standalone mode for lightweight open order queries
      // Creates a standalone InfoClient without requiring full initialization
      // No wallet, WebSocket, or account setup needed - just HTTP API call
      if (params?.standalone && params.userAddress) {
        const { userAddress } = params;
        this.#deps.debugLogger.log(
          'HyperLiquidProvider: Getting open orders in standalone mode',
          { userAddress },
        );

        const standaloneInfoClient = createStandaloneInfoClient({
          isTestnet: this.#clientService.isTestnetMode(),
        });
        const dexs = await this.#getStandaloneValidatedDexs();
        const { results, failedDexs } = await this.#queryUserDataAcrossDexs(
          { user: userAddress },
          (userParam) => standaloneInfoClient.frontendOpenOrders(userParam),
          dexs,
        );
        if (failedDexs.length > 0 && !params.throwOnUnavailable) {
          throw failedDexs[0].error;
        }

        const orders = results.flatMap(({ data }) =>
          data.map((order) => adaptOrderFromSDK(order, undefined)),
        );

        this.#deps.debugLogger.log(
          'HyperLiquidProvider: standalone open orders fetched',
          { count: orders.length },
        );

        // This address-scoped HTTP read does not restore live order state.
        if (failedDexs.length > 0) {
          throw new OrderDiscoveryError({
            orders,
            failures: [
              {
                providerId: this.protocolId,
                error: failedDexs
                  .map(({ dex, error }) => `${dex ?? 'main'}: ${error.message}`)
                  .join('; '),
              },
            ],
          });
        }
        return orders;
      }

      const userAddress = await this.#walletService.getUserAddressWithDefault(
        params?.accountId,
      );
      if (!strict && !params?.skipCache && params?.accountId === undefined) {
        const cachedOrders =
          this.#subscriptionService.getOrdersCacheIfInitialized(true, {
            userAddress,
            requirePositionSizes: true,
          });
        if (cachedOrders !== null) {
          this.#assertCacheWriteLifecycleCurrent(generation, 'Get open orders');
          this.#deps.debugLogger.log(
            'Using cached open orders from WebSocket',
            {
              count: cachedOrders.length,
            },
          );
          this.#restoreScaleOrderGroups(cachedOrders);
          return cachedOrders;
        }
      }

      // Fallback to API call
      this.#deps.debugLogger.log(
        'Fetching open orders via API',
        params?.skipCache ? '(skipCache requested)' : '(cache not initialized)',
      );

      // Read-only operation: only need client initialization
      await this.#ensureClientsInitialized();
      this.#clientService.ensureInitialized();

      const infoClient = strict
        ? this.#clientService.getInfoClient({ useHttp: true })
        : this.#clientService.getInfoClient();
      // Query orders across all enabled DEXs in parallel
      const { results: orderResults, failedDexs } =
        await this.#queryUserDataAcrossDexs(
          { user: userAddress },
          async (userParam) => {
            const orders = await infoClient.frontendOpenOrders(userParam);
            if (strict) {
              const knownTypes = Object.values(DETAILED_ORDER_TYPES);
              if (
                !Array.isArray(orders) ||
                orders.some(
                  (order) =>
                    !order ||
                    typeof order.coin !== 'string' ||
                    !order.coin.trim() ||
                    !Number.isSafeInteger(order.oid) ||
                    order.oid < 0 ||
                    !knownTypes.includes(order.orderType) ||
                    order.isTrigger !== isTPSLOrder(order.orderType) ||
                    (order.isPositionTpsl && !order.isTrigger) ||
                    typeof order.reduceOnly !== 'boolean',
                )
              ) {
                throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE);
              }
            }
            return orders;
          },
          await this.#getValidatedDexsStrict(),
        );

      if (failedDexs.length > 0 && !strict) {
        throw failedDexs[0].error;
      }

      const rawOrders = orderResults.flatMap((result) => result.data);
      let positions: Position[] = [];
      if (
        rawOrders.some(
          (order) =>
            order.isPositionTpsl && parseFloat(order.origSz || order.sz) === 0,
        )
      ) {
        // A fresh WebSocket position slice can still predate the order just
        // read over REST. Read position size from the same venue now.
        const protectionDexs = [
          ...new Set(
            rawOrders
              .filter(
                (order) =>
                  order.isPositionTpsl &&
                  parseFloat(order.origSz || order.sz) === 0,
              )
              .map((order) => parseAssetName(order.coin).dex),
          ),
        ];
        try {
          positions = await this.#fetchPositionContext(
            infoClient,
            userAddress,
            protectionDexs,
          );
        } catch (error) {
          if (!strict) {
            throw error;
          }
          // Cancellation discovery only needs the IDs and symbols.
          this.#deps.debugLogger.log(
            'Using discovered orders without position sizing',
            error,
          );
        }
      }

      this.#deps.debugLogger.log('Currently open orders received (all DEXs):', {
        count: rawOrders.length,
      });

      // Transform HyperLiquid open orders to abstract Order type using adapter
      // Raw SDK orders use 'coin', adapted positions use 'symbol'
      const orders: Order[] = (rawOrders || []).map((order) => {
        const position = positions.find((pos) => pos.symbol === order.coin);
        return adaptOrderFromSDK(order, position);
      });

      this.#assertCacheWriteLifecycleCurrent(generation, 'Get open orders');
      this.#restoreScaleOrderGroups(orders);
      if (failedDexs.length > 0) {
        throw new OrderDiscoveryError({
          orders,
          failures: [
            {
              providerId: this.protocolId,
              error: failedDexs
                .map(({ dex, error }) => `${dex ?? 'main'}: ${error.message}`)
                .join('; '),
            },
          ],
        });
      }
      return orders;
    } catch (error) {
      if (strict) {
        throw error;
      }
      this.#deps.debugLogger.log('Error getting currently open orders:', error);
      if (
        error instanceof Error &&
        error.message === PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE
      ) {
        throw error;
      }
      throw new Error(PERPS_ERROR_CODES.ORDERS_FAILED, { cause: error });
    }
  }

  /**
   * Get user funding history
   *
   * @param params - The operation parameters.
   * @param _options - Cache-control modifiers (unused — funding has no
   * provider-internal cache; coalescing happens at MarketDataService).
   * @returns A promise that resolves to the result.
   */
  async getFunding(
    params?: GetFundingParams,
    _options?: PerpsReadOptions,
  ): Promise<Funding[]> {
    try {
      this.#deps.debugLogger.log(
        'Getting user funding via HyperLiquid SDK:',
        params,
      );

      // Read-only operation: only need client initialization
      await this.#ensureClientsInitialized();
      this.#clientService.ensureInitialized();

      const infoClient = this.#clientService.getInfoClient();
      const userAddress = await this.#walletService.getUserAddressWithDefault(
        params?.accountId,
      );

      // On-demand loading: the default window is one 30-day page so the
      // initial fetch costs exactly 1 API call (~24 weight vs 312 previously).
      // When loadMoreFunding in usePerpsTransactionHistory passes explicit
      // startTime/endTime for an older 30-day page the while-loop below still
      // produces exactly 1 chunk. The 365-day max lookback is enforced by the
      // caller.
      //
      // Each chunk is fetched via fetchWindowWithAutoSplit: if a call returns
      // FUNDING_HISTORY_API_LIMIT records the window has hit the API cap and
      // the oldest records would be silently dropped. The function splits the
      // window in half and recurses until every sub-window is under the cap,
      // guaranteeing complete results regardless of position count or activity.
      const finalEndTime = params?.endTime ?? Date.now();
      const pageWindowMs =
        PERPS_TRANSACTIONS_HISTORY_CONSTANTS.FUNDING_HISTORY_PAGE_WINDOW_DAYS *
        24 *
        60 *
        60 *
        1000;
      const finalStartTime = params?.startTime ?? finalEndTime - pageWindowMs; // Default: most recent 30-day window only

      const minSplitWindowMs =
        PERPS_TRANSACTIONS_HISTORY_CONSTANTS.MIN_SPLIT_WINDOW_MS;
      const apiLimit =
        PERPS_TRANSACTIONS_HISTORY_CONSTANTS.FUNDING_HISTORY_API_LIMIT;

      // Fetches a single window. If the result hits the API cap the window is
      // split in half and both halves are fetched in parallel, recursively,
      // until every sub-window is under the cap.
      const fetchWindowWithAutoSplit = async (
        windowStart: number,
        windowEnd: number,
      ): Promise<Awaited<ReturnType<typeof infoClient.userFunding>>> => {
        const result = await infoClient.userFunding({
          user: userAddress,
          startTime: windowStart,
          endTime: windowEnd,
        });
        const records = result ?? [];
        if (
          records.length >= apiLimit &&
          windowEnd - windowStart > minSplitWindowMs
        ) {
          const mid = windowStart + Math.floor((windowEnd - windowStart) / 2);
          const [left, right] = await Promise.all([
            fetchWindowWithAutoSplit(windowStart, mid),
            fetchWindowWithAutoSplit(mid, windowEnd),
          ]);
          return [...(left ?? []), ...(right ?? [])];
        }
        return records;
      };

      const chunks: { start: number; end: number }[] = [];
      let chunkEnd = finalEndTime;
      while (chunkEnd > finalStartTime) {
        const chunkStart = Math.max(finalStartTime, chunkEnd - pageWindowMs);
        chunks.push({ start: chunkStart, end: chunkEnd });
        chunkEnd = chunkStart;
      }

      const pages = await Promise.all(
        chunks.map((chunk) => fetchWindowWithAutoSplit(chunk.start, chunk.end)),
      );

      // Deduplicate at chunk boundaries — adjacent windows share their boundary
      // timestamp (chunkEnd of N === chunkStart of N+1) and the API is
      // inclusive on both sides, so a record can appear in both adjacent calls.
      // Funding records share a zero hash, so we key on time + coin instead.
      const seen = new Set<string>();
      const allRaw = pages.flat().filter((record) => {
        const key = `${record.time}-${record.delta.coin}`;
        if (seen.has(key)) {
          return false;
        }
        seen.add(key);
        return true;
      });
      allRaw.sort((a, b) => a.time - b.time);

      this.#deps.debugLogger.log('User funding received:', {
        count: allRaw.length,
        chunks: chunks.length,
      });

      // Transform HyperLiquid funding to abstract Funding type
      const funding: Funding[] = allRaw.map(({ delta, hash, time }) => ({
        symbol: delta.coin,
        amountUsd: delta.usdc,
        rate: delta.fundingRate,
        timestamp: time,
        ...(HYPERLIQUID_ZERO_HASH.test(hash) ? {} : { transactionHash: hash }),
      }));

      return funding;
    } catch (error) {
      this.#deps.debugLogger.log('Error getting user funding:', error);
      if (params?.throwOnUnavailable) {
        throw createHistoryReadError(error);
      }
      return [];
    }
  }

  /**
   * Get user non-funding ledger updates (deposits, transfers, withdrawals)
   *
   * @param params - The operation parameters.
   * @param params.accountId - The CAIP account ID.
   * @param params.startTime - Start timestamp in milliseconds.
   * @param params.endTime - End timestamp in milliseconds.
   * @param params.throwOnUnavailable - Reject if the history could not be read.
   * @returns The result of the operation.
   */
  async getUserNonFundingLedgerUpdates(params?: {
    accountId?: string;
    startTime?: number;
    endTime?: number;
    throwOnUnavailable?: boolean;
  }): Promise<RawLedgerUpdate[]> {
    try {
      // Read-only operation: only need client initialization
      await this.#ensureClientsInitialized();
      this.#clientService.ensureInitialized();

      const infoClient = this.#clientService.getInfoClient();
      const userAddress = await this.#walletService.getUserAddressWithDefault(
        params?.accountId as CaipAccountId | undefined,
      );

      const rawLedgerUpdates = await infoClient.userNonFundingLedgerUpdates({
        user: userAddress,
        startTime: params?.startTime ?? 0,
        endTime: params?.endTime,
      });

      return rawLedgerUpdates ?? [];
    } catch (error) {
      this.#deps.logger.error(
        ensureError(
          error,
          'HyperLiquidProvider.getUserNonFundingLedgerUpdates',
        ),
        this.#getErrorContext('getUserNonFundingLedgerUpdates', params),
      );
      if (params?.throwOnUnavailable) {
        throw createHistoryReadError(error);
      }
      return [];
    }
  }

  /**
   * Return whether the active wallet can submit Hyperliquid actions.
   *
   * @returns The provider-owned account support result.
   */
  async getAccountSupport(): Promise<PerpsAccountSupport> {
    await this.#ensureReady();
    const context = {
      lifecycleGeneration: this.#lifecycleGeneration,
      network: this.#clientService.isTestnetMode() ? 'testnet' : 'mainnet',
      userAddress: await this.#walletService.getUserAddressWithDefault(),
    } satisfies AccountSupportContext;
    const support = await this.#getAccountSupportForContext(context);
    await this.#assertAccountContextCurrent(context, 'Account support read');
    return support;
  }

  /**
   * Resolve the provider's currently active CAIP account identifier.
   * Used by the MarketDataService REST coalesce layer so cached payloads
   * are keyed by the actual resolved address rather than a shared
   * "default" sentinel — prevents one account's data from being served
   * after an account switch within the coalesce TTL window.
   *
   * @returns CAIP account id for the currently selected HyperLiquid account.
   */
  async getCurrentAccountId(): Promise<CaipAccountId> {
    return this.#walletService.getCurrentAccountId();
  }

  /**
   * Get user history (deposits, withdrawals, transfers)
   *
   * @param params - The operation parameters.
   * @param params.accountId - The CAIP account ID.
   * @param params.startTime - Start timestamp in milliseconds.
   * @param params.endTime - End timestamp in milliseconds.
   * @param params.throwOnUnavailable - Reject if the history could not be read.
   * @returns The result of the operation.
   */
  async getUserHistory(params?: {
    accountId?: CaipAccountId;
    startTime?: number;
    endTime?: number;
    throwOnUnavailable?: boolean;
  }): Promise<UserHistoryItem[]> {
    try {
      // Read-only operation: only need client initialization
      await this.#ensureClientsInitialized();
      this.#clientService.ensureInitialized();

      const infoClient = this.#clientService.getInfoClient();
      const userAddress = await this.#walletService.getUserAddressWithDefault(
        params?.accountId,
      );

      const rawLedgerUpdates = await infoClient.userNonFundingLedgerUpdates({
        user: userAddress,
        startTime: params?.startTime ?? 0,
        endTime: params?.endTime,
      });

      // Transform the raw ledger updates to UserHistoryItem format
      return adaptHyperLiquidLedgerUpdateToUserHistoryItem(rawLedgerUpdates);
    } catch (error) {
      this.#deps.logger.error(
        ensureError(error, 'HyperLiquidProvider.getUserHistory'),
        this.#getErrorContext('getUserHistory'),
      );
      if (params?.throwOnUnavailable) {
        throw createHistoryReadError(error);
      }
      return [];
    }
  }

  async getHistoricalPortfolio(
    params?: GetHistoricalPortfolioParams,
  ): Promise<HistoricalPortfolioResult> {
    try {
      this.#deps.debugLogger.log(
        'Getting historical portfolio via HyperLiquid SDK:',
        params,
      );

      // Read-only operation: only need client initialization
      await this.#ensureClientsInitialized();
      this.#clientService.ensureInitialized();

      const infoClient = this.#clientService.getInfoClient();
      const userAddress = await this.#walletService.getUserAddressWithDefault(
        params?.accountId,
      );

      // Get portfolio data
      const portfolioData = await infoClient.portfolio({
        user: userAddress,
      });

      // Calculate target time (default to 24 hours ago)
      const targetTime = Date.now() - 24 * 60 * 60 * 1000;

      // Get UTC 00:00 of the target day
      const targetDate = new Date(targetTime);
      const targetTimestamp = targetDate.getTime();

      // Get the account value history from the last week's data
      const weeklyPeriod = portfolioData?.[1];
      const weekData = weeklyPeriod?.[1];
      const accountValueHistory = weekData?.accountValueHistory || [];

      // Find entries that are before the target timestamp, then get the closest one
      const entriesBeforeTarget = accountValueHistory.filter(
        ([timestamp]) => timestamp < targetTimestamp,
      );

      let closestEntry = null;
      let smallestDiff = Infinity;
      for (const entry of entriesBeforeTarget) {
        const [timestamp] = entry;
        const diff = targetTimestamp - timestamp;
        if (diff < smallestDiff) {
          smallestDiff = diff;
          closestEntry = entry;
        }
      }

      const result: HistoricalPortfolioResult = closestEntry
        ? {
            accountValue1dAgo: closestEntry[1] || '0',
            timestamp: closestEntry[0] || 0,
          }
        : {
            accountValue1dAgo:
              accountValueHistory?.[accountValueHistory.length - 1]?.[1] || '0',
            timestamp: 0,
          };

      this.#deps.debugLogger.log('Historical portfolio result:', result);
      return result;
    } catch (error) {
      this.#deps.debugLogger.log('Error getting historical portfolio:', error);
      return {
        accountValue1dAgo: '0',
        timestamp: 0,
      };
    }
  }

  /**
   * Get account state
   * Aggregates balances across all enabled DEXs (main + HIP-3)
   *
   * @param params - The operation parameters.
   * @returns A promise that resolves to the result.
   */
  async getAccountState(params?: GetAccountStateParams): Promise<AccountState> {
    return this.#readAccountState(params);
  }

  async #readAccountState(
    params?: GetAccountStateParams,
    expectedMode?: HyperLiquidAbstractionMode,
  ): Promise<AccountState> {
    try {
      // Path 0: Standalone mode for lightweight account state queries
      // Creates a standalone InfoClient without requiring full initialization
      // No wallet, WebSocket, or account setup needed - just HTTP API call
      // Use for discovery use cases like checking if user has perps funds
      if (params?.standalone && params.userAddress) {
        const { userAddress } = params;
        this.#deps.debugLogger.log(
          'HyperLiquidProvider: Getting account state in standalone mode',
          { userAddress },
        );

        const standaloneInfoClient = createStandaloneInfoClient({
          isTestnet: this.#clientService.isTestnetMode(),
        });
        const dexs = await this.#getStandaloneValidatedDexs();
        const strictAccountRead = params.throwOnUnavailable === true;
        const [
          standaloneSpotStateResult,
          standalonePerpsResults,
          standaloneAbstractionResult,
        ] = await Promise.all([
          standaloneInfoClient
            .spotClearinghouseState({ user: userAddress })
            .catch((error: unknown) => {
              if (strictAccountRead) {
                throw error;
              }
              this.#deps.debugLogger.log(
                'Standalone spot state fetch failed — falling back to perps-only totals',
                {
                  error: ensureError(
                    error,
                    'HyperLiquidProvider.getAccountState.standalone.spot',
                  ).message,
                },
              );
              return null;
            }),
          queryStandaloneClearinghouseStates(
            standaloneInfoClient,
            userAddress,
            dexs,
            strictAccountRead,
          ),
          standaloneInfoClient
            .userAbstraction({ user: userAddress })
            .catch((error: unknown) => {
              this.#deps.debugLogger.log(
                'Standalone userAbstraction fetch failed; spot fold disabled until the mode resolves',
                {
                  error: ensureError(
                    error,
                    'HyperLiquidProvider.getAccountState.standalone.abstraction',
                  ).message,
                },
              );
              return null;
            }),
        ]);

        // No DEX answered: the account is unknown, not empty.
        if (standalonePerpsResults.results.length === 0) {
          throw new Error(PERPS_ERROR_CODES.ACCOUNT_STATE_FAILED);
        }
        // Aggregate account states across all DEXs, then apply spot-backed
        // adjustments so streamed/standalone/full paths report the same totals.
        const dexAccountStates = standalonePerpsResults.results.map(
          ({ data: perpsState }) => adaptAccountStateFromSDK(perpsState),
        );
        const aggregatedAccountState = addSpotBalanceToAccountState(
          aggregateAccountStates(dexAccountStates),
          standaloneSpotStateResult,
          {
            foldIntoCollateral: hyperLiquidModeFoldsSpot(
              standaloneAbstractionResult,
            ),
            abstractionMode: standaloneAbstractionResult,
            rejectMalformedLedger: strictAccountRead,
          },
        );
        // The read mode, so clients can pass it to calculateAccountSummary.
        if (standaloneAbstractionResult) {
          aggregatedAccountState.accountMode = standaloneAbstractionResult;
        }
        if (standalonePerpsResults.failedDexs.length > 0) {
          aggregatedAccountState.unavailableSubAccounts =
            standalonePerpsResults.failedDexs.map(({ dex }) => dex ?? '');
        }

        this.#deps.debugLogger.log(
          'HyperLiquidProvider: standalone account state fetched',
          { totalBalance: aggregatedAccountState.totalBalance },
        );

        return aggregatedAccountState;
      }

      this.#deps.debugLogger.log('Getting account state via HyperLiquid SDK');

      // Read-only operation: only need client initialization
      await this.#ensureClientsInitialized();
      this.#clientService.ensureInitialized();

      const infoClient = this.#clientService.getInfoClient();
      const userAddress = await this.#walletService.getUserAddressWithDefault(
        params?.accountId,
      );

      this.#deps.debugLogger.log(
        'User address for account state:',
        userAddress,
      );
      this.#deps.debugLogger.log(
        'Network mode:',
        this.#clientService.isTestnetMode() ? 'TESTNET' : 'MAINNET',
      );

      const dexs = await this.#getValidatedDexsStrict();
      // Get Spot balance, Perps states across DEXs, and the HL abstraction
      // mode (Unified / Standard / Portfolio / DEX-abstraction). Mode decides
      // whether spot USDC is perps collateral — see addSpotBalanceToAccountState.
      // Lenient callers keep a partial total when one DEX or the spot read
      // fails. `throwOnUnavailable` rejects that snapshot so aggregated mode
      // can mark the venue unavailable instead of complete.
      const [spotStateResult, perpsStateResult, abstractionResult] =
        await Promise.allSettled([
          infoClient.spotClearinghouseState({ user: userAddress }),
          this.#queryUserDataAcrossDexs(
            { user: userAddress },
            (userParam) => infoClient.clearinghouseState(userParam),
            dexs,
          ),
          infoClient.userAbstraction({ user: userAddress }),
        ]);
      const spotState =
        spotStateResult.status === 'fulfilled' ? spotStateResult.value : null;
      const abstractionMode =
        abstractionResult.status === 'fulfilled'
          ? abstractionResult.value
          : null;
      if (expectedMode !== undefined && abstractionMode !== expectedMode) {
        throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE);
      }
      if (abstractionResult.status === 'rejected') {
        this.#deps.debugLogger.log(
          'User abstraction fetch failed; spot fold disabled until the mode resolves',
          {
            error: ensureError(
              abstractionResult.reason,
              'HyperLiquidProvider.getAccountState.abstraction',
            ).message,
          },
        );
      }
      const perpsResponse =
        perpsStateResult.status === 'fulfilled'
          ? perpsStateResult.value
          : {
              results: [],
              failedDexs: [
                {
                  dex: null,
                  error: ensureError(
                    perpsStateResult.reason,
                    'HyperLiquidProvider.getAccountState.perps',
                  ),
                },
              ],
            };
      const perpsStateResults = perpsResponse.results;
      const failedPerpsDexs = perpsResponse.failedDexs;

      const strictAccountRead = params?.throwOnUnavailable === true;
      const spotReadFailed = spotStateResult.status === 'rejected';
      const perpsReadIncomplete =
        perpsStateResults.length === 0 ||
        (strictAccountRead && failedPerpsDexs.length > 0);
      if (perpsReadIncomplete || (strictAccountRead && spotReadFailed)) {
        const failedDexNames = failedPerpsDexs.map(({ dex }) => dex ?? 'main');
        const spotErrorMessage = spotReadFailed
          ? ensureError(
              spotStateResult.reason,
              'HyperLiquidProvider.getAccountState.spot',
            ).message
          : undefined;
        throw new Error(
          `Failed to fetch account state (failedDexs=[${failedDexNames.join(',')}], spotError=${spotErrorMessage ?? 'none'})`,
        );
      }

      if (spotReadFailed) {
        this.#deps.debugLogger.log(
          'Spot state fetch failed during account state aggregation',
          {
            error: ensureError(
              spotStateResult.reason,
              'HyperLiquidProvider.getAccountState.spot',
            ).message,
          },
        );
      }

      if (failedPerpsDexs.length > 0) {
        this.#deps.debugLogger.log(
          'Perps account state completed with partial DEX failures',
          {
            failedDexs: failedPerpsDexs.map(
              ({ dex, error }) => `${dex ?? 'main'}:${error.message}`,
            ),
          },
        );
      }

      this.#deps.debugLogger.log('Spot state:', spotState);
      this.#deps.debugLogger.log('Perps states (all DEXs):', {
        dexCount: perpsStateResults.length,
      });

      // Aggregate account states from all DEXs
      // Each DEX has independent positions and margin, we sum them
      const dexAccountStates = perpsStateResults.map((result) => {
        const dexAccountState = adaptAccountStateFromSDK(result.data);
        this.#deps.debugLogger.log(
          `DEX ${result.dex ?? 'main'} account state:`,
          {
            totalBalance: dexAccountState.totalBalance,
            spendableBalance: dexAccountState.spendableBalance,
            withdrawableBalance: dexAccountState.withdrawableBalance,
            marginUsed: dexAccountState.marginUsed,
            unrealizedPnl: dexAccountState.unrealizedPnl,
          },
        );
        return dexAccountState;
      });
      const aggregatedAccountState = addSpotBalanceToAccountState(
        aggregateAccountStates(dexAccountStates),
        spotState,
        {
          foldIntoCollateral: hyperLiquidModeFoldsSpot(abstractionMode),
          abstractionMode,
          rejectMalformedLedger: strictAccountRead,
        },
      );

      // Build per-sub-account breakdown (HIP-3 DEXs map to sub-accounts)
      const subAccountBreakdown: Record<
        string,
        {
          spendableBalance: string;
          withdrawableBalance: string;
          totalBalance: string;
        }
      > = {};
      perpsStateResults.forEach((result) => {
        const { dex, data: perpsState } = result;
        const dexAccountState = adaptAccountStateFromSDK(perpsState);
        const subAccountKey = dex ?? ''; // Empty string for main DEX

        subAccountBreakdown[subAccountKey] = {
          spendableBalance: dexAccountState.spendableBalance,
          withdrawableBalance: dexAccountState.withdrawableBalance,
          totalBalance: dexAccountState.totalBalance,
        };
      });

      // Add sub-account breakdown to result
      aggregatedAccountState.subAccountBreakdown = subAccountBreakdown;
      // The read mode, so clients can pass it to calculateAccountSummary.
      if (abstractionMode !== null) {
        aggregatedAccountState.accountMode = abstractionMode;
      }
      // The totals exclude DEXs that did not answer; say which.
      if (failedPerpsDexs.length > 0) {
        aggregatedAccountState.unavailableSubAccounts = failedPerpsDexs.map(
          ({ dex }) => dex ?? '',
        );
      }

      this.#deps.debugLogger.log(
        'Aggregated account state:',
        aggregatedAccountState,
      );

      return aggregatedAccountState;
    } catch (error) {
      this.#deps.logger.error(
        ensureError(error, 'HyperLiquidProvider.getAccountState'),
        this.#getErrorContext('getAccountState', {
          accountId: params?.accountId,
        }),
      );
      // Re-throw the error so the controller can handle it properly
      // This allows the UI to show proper error messages instead of zeros
      throw ensureError(error, 'HyperLiquidProvider.getAccountState');
    }
  }

  /**
   * Get available markets with multi-DEX aggregation support (HIP-3)
   * Handles three query patterns:
   * 1. Symbol filtering: Groups symbols by DEX, fetches in parallel
   * 2. Multi-DEX aggregation: Fetches from all enabled DEXs when no specific DEX requested
   * 3. Single DEX query: Fetches from main or specific DEX
   *
   * @param params - Optional parameters for filtering
   * @returns A promise that resolves to the result.
   */
  async getMarkets(params?: GetMarketsParams): Promise<MarketInfo[]> {
    try {
      // Path 0: Standalone mode for lightweight discovery queries
      // Creates a standalone InfoClient without requiring full initialization
      // No wallet, WebSocket, or account setup needed - just HTTP API call
      // Use for discovery use cases like checking if a perps market exists
      if (params?.standalone) {
        this.#deps.debugLogger.log(
          'HyperLiquidProvider: Getting markets in standalone mode',
          { symbolCount: params?.symbols?.length },
        );

        // Create standalone client - bypasses all initialization (wallet, WebSocket, etc.)
        const standaloneInfoClient = createStandaloneInfoClient({
          isTestnet: this.#clientService.isTestnetMode(),
        });

        // Simple path: fetch main DEX markets only (no HIP-3 multi-DEX)
        const meta = await standaloneInfoClient.meta();

        if (!meta?.universe || !Array.isArray(meta.universe)) {
          throw new Error(
            'Invalid universe data received from HyperLiquid API',
          );
        }

        // Transform to MarketInfo format
        const markets = meta.universe.map((asset) =>
          adaptMarketFromSDK(asset, meta.marginTables),
        );

        // Filter by symbols if provided
        if (params?.symbols?.length) {
          return markets.filter((market) =>
            params.symbols?.some(
              (symbol) => market.name.toUpperCase() === symbol.toUpperCase(),
            ),
          );
        }

        return markets;
      }

      // Ensure full initialization including asset mapping
      // This is deduplicated - concurrent calls wait for the same promise
      await this.#ensureReady();

      // Path 1: Symbol filtering - group by DEX and fetch in parallel
      if (params?.symbols && params.symbols.length > 0) {
        this.#deps.debugLogger.log(
          'HyperLiquidProvider: Getting markets with symbol filter',
          {
            symbolCount: params.symbols.length,
          },
        );

        // Group symbols by DEX
        const symbolsByDex = new Map<string | null, string[]>();
        params.symbols.forEach((symbol) => {
          const { dex } = parseAssetName(symbol);
          const existing = symbolsByDex.get(dex);
          if (existing) {
            existing.push(symbol);
          } else {
            symbolsByDex.set(dex, [symbol]);
          }
        });

        // Query each unique DEX in parallel (with caching)
        const marketArrays = await Promise.all(
          Array.from(symbolsByDex.keys()).map(async (dex) =>
            this.#fetchMarketsForDex({
              dex,
              skipFilters: params?.skipFilters,
              skipCache: params?.skipCache,
            }),
          ),
        );

        // Combine and filter by requested symbols
        const allMarkets = marketArrays.flat();
        return allMarkets.filter((market) =>
          params.symbols?.some(
            (symbol) => market.name.toLowerCase() === symbol.toLowerCase(),
          ),
        );
      }

      // Path 2: Multi-DEX aggregation - fetch from all enabled DEXs
      if (!params?.dex && this.#hip3Enabled) {
        // Determine which DEXs to query based on skipFilters flag
        const dexsToQuery = params?.skipFilters
          ? await this.#getAllAvailableDexs()
          : await (params?.requireComplete
              ? this.#getValidatedDexsStrict()
              : this.#getValidatedDexs());

        if (dexsToQuery.length > 1) {
          // More than just main DEX
          this.#deps.debugLogger.log(
            'HyperLiquidProvider: Fetching markets from DEXs',
            {
              dexCount: dexsToQuery.length,
              skipFilters: params?.skipFilters ?? false,
            },
          );

          const marketArrays = await Promise.all(
            dexsToQuery.map(async (dex) => {
              try {
                return await this.#fetchMarketsForDex({
                  dex,
                  skipFilters: params?.skipFilters,
                  skipCache: params?.skipCache,
                });
              } catch (error) {
                this.#deps.logger.error(
                  ensureError(error, 'HyperLiquidProvider.getMarkets'),
                  this.#getErrorContext('getMarkets.multiDex', {
                    dex: dex ?? 'main',
                  }),
                );
                if (params?.requireComplete) {
                  throw error;
                }
                return []; // Continue with other DEXs on error
              }
            }),
          );

          return marketArrays.flat();
        }
      }

      // Path 3: Single DEX query (main DEX or specific DEX) - with caching
      this.#deps.debugLogger.log(
        'HyperLiquidProvider: Getting markets for single DEX',
        {
          dex: params?.dex ?? 'main',
        },
      );

      return await this.#fetchMarketsForDex({
        dex: params?.dex ?? null,
        skipFilters: params?.skipFilters,
        skipCache: params?.skipCache,
      });
    } catch (error) {
      this.#deps.logger.error(
        ensureError(error, 'HyperLiquidProvider.getMarkets'),
        this.#getErrorContext('getMarkets', {
          dex: params?.dex,
          symbolCount: params?.symbols?.length,
        }),
      );
      if (params?.requireComplete) {
        throw error;
      }
      return [];
    }
  }

  /**
   * Get list of available HIP-3 DEXs that have markets
   * Useful for debugging and manual DEX selection
   *
   * @returns Array of DEX names (excluding main DEX)
   */
  async getAvailableHip3Dexs(): Promise<string[]> {
    try {
      // Read-only operation: only need client initialization
      await this.#ensureClientsInitialized();
      this.#clientService.ensureInitialized();

      if (!this.#hip3Enabled) {
        this.#deps.debugLogger.log('HIP-3 disabled, no DEXs available');
        return [];
      }

      const infoClient = this.#clientService.getInfoClient();

      // Get all DEXs from API
      const allDexs = await infoClient.perpDexs();

      if (!allDexs || !Array.isArray(allDexs)) {
        this.#deps.debugLogger.log('perpDexs() returned invalid data');
        return [];
      }

      // Extract HIP-3 DEX names (filter out null which is main DEX)
      const hip3DexNames: string[] = [];
      allDexs.forEach((dex) => {
        if (dex !== null && hasProperty(dex, 'name')) {
          hip3DexNames.push(dex.name);
        }
      });

      this.#deps.debugLogger.log(
        `Found ${hip3DexNames.length} HIP-3 DEXs from perpDexs() API`,
      );

      // Filter to only DEXs that have markets
      const dexsWithMarkets: string[] = [];
      await Promise.all(
        hip3DexNames.map(async (dexName) => {
          try {
            const meta = await this.#getCachedMeta({ dexName });
            if (
              meta.universe &&
              Array.isArray(meta.universe) &&
              meta.universe.length > 0
            ) {
              dexsWithMarkets.push(dexName);
              this.#deps.debugLogger.log(
                `  ✅ ${dexName}: ${meta.universe.length} markets`,
              );
            } else {
              this.#deps.debugLogger.log(`  ⚠️ ${dexName}: no markets`);
            }
          } catch (error) {
            this.#deps.debugLogger.log(
              `  ❌ ${dexName}: error querying`,
              error,
            );
          }
        }),
      );

      this.#deps.debugLogger.log(
        `${dexsWithMarkets.length} DEXs have markets:`,
        dexsWithMarkets,
      );
      return dexsWithMarkets.sort((a, b) => a.localeCompare(b));
    } catch (error) {
      this.#deps.logger.error(
        ensureError(error, 'HyperLiquidProvider.getAvailableHip3Dexs'),
        this.#getErrorContext('getAvailableHip3Dexs'),
      );
      return [];
    }
  }

  /**
   * Get allMids for a DEX — uses WS snapshot as primary source, REST as fallback.
   *
   * @param infoClient - The HyperLiquid info client (used only on cold start).
   * @param dexParam - Optional DEX parameter (empty string for main DEX).
   * @returns allMids record.
   */
  async #getAllMids(
    infoClient: ReturnType<
      typeof HyperLiquidClientService.prototype.getInfoClient
    >,
    dexParam?: string,
  ): Promise<Record<string, string>> {
    const wsSnapshot =
      this.#subscriptionService.getLastAllMidsSnapshot?.(dexParam);
    if (wsSnapshot) {
      return wsSnapshot;
    }

    this.#deps.debugLogger.log(
      '[getMarketDataWithPrices] No WS allMids snapshot, falling back to REST',
      { dexParam: dexParam ?? 'main' },
    );
    const mids = await infoClient.allMids(
      dexParam ? { dex: dexParam } : undefined,
    );
    return mids ?? {};
  }

  async #fetchSingleDexFresh(
    infoClient: ReturnType<
      typeof HyperLiquidClientService.prototype.getInfoClient
    >,
    dex: string | null,
    lifecycleGeneration: number,
  ): Promise<DexFetchResult> {
    const dexParam = dex ?? '';
    let metaAndCtxs: [MetaResponse | null, PerpsAssetCtx[]] | null = null;
    try {
      metaAndCtxs = await infoClient.metaAndAssetCtxs(
        dexParam ? { dex: dexParam } : undefined,
      );
    } catch (error) {
      return {
        dex,
        meta: null,
        assetCtxs: [],
        allMids: {},
        success: false,
        failedStep: 'metaAndAssetCtxs',
        errorMessage: ensureError(
          error,
          'HyperLiquidProvider.getMarketDataWithPrices.metaAndAssetCtxs',
        ).message,
      };
    }

    const meta = metaAndCtxs?.[0] ?? null;
    const assetCtxs = metaAndCtxs?.[1] ?? [];

    let dexAllMids: Record<string, string> = {};
    let allMidsErrorMessage: string | undefined;
    try {
      dexAllMids = await this.#getAllMids(infoClient, dexParam || undefined);
    } catch (error) {
      allMidsErrorMessage = ensureError(
        error,
        'HyperLiquidProvider.getMarketDataWithPrices.allMids',
      ).message;
    }

    if (meta?.universe) {
      await this.#cacheDexMetadataFromRead({
        dex,
        meta,
        assetCtxs,
        lifecycleGeneration,
      });
    }

    return {
      dex,
      meta,
      assetCtxs,
      allMids: dexAllMids,
      success: Boolean(meta?.universe),
      failedStep: allMidsErrorMessage ? 'allMids' : undefined,
      errorMessage: allMidsErrorMessage,
    };
  }

  /**
   * Filter out successful HIP-3 DexFetchResults whose collateral token is
   * not USDC, so getMarketDataWithPrices enforces the same USDC-only policy
   * as market discovery (#fetchMarketsForDex) and order placement
   * (#handleHip3PreOrder) — otherwise a non-USDC HIP-3 market could appear
   * in overview data (and the cached stale snapshot derived from it) while
   * order placement rejects it (TAT-3304).
   *
   * Main-DEX results (dex === null) and already-failed results pass through
   * unchanged. #isUsdcCollateralDex fails closed, and on an unexpected
   * error checking it (e.g. a spotMeta fetch failure) this also fails
   * closed by dropping the DEX's result, rather than failing the whole
   * method and losing main-DEX overview data.
   *
   * @param results - The DEX fetch results to filter.
   * @returns A promise that resolves to the filtered results.
   */
  async #excludeNonUsdcCollateralResults(
    results: DexFetchResult[],
  ): Promise<DexFetchResult[]> {
    return Promise.all(
      results.map(async (result) => {
        if (result.dex === null || !result.success) {
          return result;
        }

        let isUsdcDex: boolean;
        try {
          isUsdcDex = await this.#isUsdcCollateralDex(result.dex);
        } catch (error) {
          this.#deps.debugLogger.log(
            'HyperLiquidProvider: Failed to check collateral type for HIP-3 DEX; excluding from market data',
            {
              dex: result.dex,
              error: ensureError(
                error,
                'HyperLiquidProvider.excludeNonUsdcCollateralResults',
              ).message,
            },
          );
          isUsdcDex = false;
        }

        if (isUsdcDex) {
          return result;
        }

        this.#deps.debugLogger.log(
          'HyperLiquidProvider: Excluding non-USDC-collateral HIP-3 DEX from market data',
          { dex: result.dex },
        );

        return {
          ...result,
          meta: null,
          assetCtxs: [],
          allMids: {},
          success: false,
        };
      }),
    );
  }

  #mergeDexResultsInto(
    results: DexFetchResult[],
    combinedUniverse: MetaResponse['universe'],
    combinedAssetCtxs: PerpsAssetCtx[],
    combinedAllMids: Record<string, string>,
  ): void {
    results.forEach((result) => {
      if (result.success && result.meta?.universe) {
        const marketsFromDex = result.meta.universe;
        const filteredMarketsWithContexts = marketsFromDex
          .map((market, index) => ({
            market,
            assetCtx: result.assetCtxs[index],
          }))
          .filter(
            ({ market }) =>
              result.dex === null ||
              shouldIncludeMarket(
                market.name,
                result.dex,
                this.#hip3Enabled,
                this.#compiledAllowlistPatterns,
                this.#compiledBlocklistPatterns,
              ),
          );

        combinedUniverse.push(
          ...filteredMarketsWithContexts.map(({ market }) => market),
        );
        combinedAssetCtxs.push(
          ...filteredMarketsWithContexts.map(({ assetCtx }) => assetCtx),
        );
        Object.assign(combinedAllMids, result.allMids);
      }
    });
  }

  #cacheFreshMarketDataSnapshot(
    marketData: PerpsMarketData[],
    results: DexFetchResult[],
  ): PerpsMarketData[] {
    const freshMarketData = marketData.map((market) => ({
      ...market,
      isStale: false,
    }));
    this.#cachedMarketDataWithPrices = {
      data: freshMarketData.map((market) => ({ ...market })),
      timestamp: Date.now(),
      contributingDexs: results
        .filter((result) => result.success && result.meta?.universe)
        .map((result) => result.dex ?? 'main'),
      failedDexs: results
        .filter((result) => !result.success)
        .map((result) => result.dex ?? 'main'),
    };
    return freshMarketData;
  }

  #getStaleMarketDataSnapshot(): PerpsMarketData[] | null {
    if (!this.#cachedMarketDataWithPrices) {
      return null;
    }

    return this.#cachedMarketDataWithPrices.data.map((market) => ({
      ...market,
      isStale: true,
    }));
  }

  /**
   * Get market data with prices, volumes, and 24h changes
   * Aggregates data from all enabled DEXs (main + HIP-3) when equity is enabled
   *
   * Note: This is called once during initialization and cached by PerpsStreamManager.
   * Real-time price updates come from WebSocket subscriptions, not this method.
   *
   * @returns A promise that resolves to the combined market data from all enabled DEXs.
   */
  async getMarketDataWithPrices(): Promise<PerpsMarketData[]> {
    const lifecycleGeneration = this.#lifecycleGeneration;
    this.#deps.debugLogger.log(
      'Getting market data with prices via HyperLiquid SDK',
    );

    // Ensure asset mapping is built first (populates meta cache)
    // This guarantees buildAssetMapping has run before we check cache,
    // eliminating duplicate metaAndAssetCtxs API calls from race conditions
    await this.#ensureReady();

    // Use HTTP transport for market data fetches — these are one-shot request/response calls
    // that don't benefit from WebSocket. When the WebSocket is in CONNECTING state (after app
    // backgrounding or network transitions), the SDK buffers messages causing timeouts.
    const infoClient = this.#clientService.getInfoClient({ useHttp: true });

    // Get enabled DEXs respecting feature flags (uses cached perpDexs)
    const enabledDexs = await this.#getValidatedDexs();

    // Fetch meta, assetCtxs, and allMids for each enabled DEX in parallel.
    // Check the meta cache first to avoid redundant API calls when buildAssetMapping
    // has already populated it; on cache miss, delegate to #fetchSingleDexFresh.
    const dexDataResults = await Promise.all(
      enabledDexs.map(async (dex) => {
        const dexParam = dex ?? '';
        const cachedMeta = this.#cachedMetaByDex.get(dex);
        if (!cachedMeta) {
          this.#deps.debugLogger.log(
            `[getMarketDataWithPrices] Cache miss for ${dex ?? 'main'}, fetching`,
          );
          return this.#fetchSingleDexFresh(
            infoClient,
            dex,
            lifecycleGeneration,
          );
        }

        this.#deps.debugLogger.log(
          `[getMarketDataWithPrices] Using cached meta for ${dex ?? 'main'}`,
          { universeSize: cachedMeta.universe.length },
        );

        let metaForDex = cachedMeta;
        let assetCtxs =
          this.#subscriptionService.getDexAssetCtxsCache(dexParam) ?? [];
        let failedStep: DexFetchFailureStep | undefined;
        let errorMessage: string | undefined;

        if (assetCtxs.length !== metaForDex.universe.length) {
          try {
            const freshResult = await infoClient.metaAndAssetCtxs(
              dexParam ? { dex: dexParam } : undefined,
            );
            const freshMeta = freshResult?.[0] ?? null;
            const freshAssetCtxs = freshResult?.[1] ?? [];

            if (freshAssetCtxs.length !== freshMeta?.universe?.length) {
              return {
                dex,
                meta: null,
                assetCtxs: [],
                allMids: {},
                success: false,
                failedStep: 'metaAndAssetCtxs' as const,
                errorMessage:
                  'metaAndAssetCtxs returned mismatched universe/assetCtxs lengths',
              };
            }

            metaForDex = freshMeta;
            assetCtxs = freshAssetCtxs;
            await this.#cacheDexMetadataFromRead({
              dex,
              meta: freshMeta,
              assetCtxs,
              lifecycleGeneration,
            });
          } catch (error) {
            return {
              dex,
              meta: null,
              assetCtxs: [],
              allMids: {},
              success: false,
              failedStep: 'metaAndAssetCtxs' as const,
              errorMessage: ensureError(
                error,
                'HyperLiquidProvider.getMarketDataWithPrices.metaAndAssetCtxs',
              ).message,
            };
          }
        }

        let dexAllMids: Record<string, string> = {};
        try {
          dexAllMids = await this.#getAllMids(
            infoClient,
            dexParam || undefined,
          );
        } catch (error) {
          failedStep = 'allMids';
          errorMessage = ensureError(
            error,
            'HyperLiquidProvider.getMarketDataWithPrices.allMids',
          ).message;
        }

        return {
          dex,
          meta: metaForDex,
          assetCtxs,
          allMids: dexAllMids,
          success: true,
          failedStep,
          errorMessage,
        };
      }),
    );

    // TAT-3304: Exclude non-USDC-collateral HIP-3 DEXs before merging, so
    // getMarketDataWithPrices (and the stale snapshot #cacheFreshMarketDataSnapshot
    // derives from it) enforces the same USDC-only policy as market discovery
    // and order placement.
    const usdcFilteredDexDataResults =
      await this.#excludeNonUsdcCollateralResults(dexDataResults);

    // Combine universe, assetCtxs, and allMids from all DEXs
    const combinedUniverse: MetaResponse['universe'] = [];
    const combinedAssetCtxs: PerpsAssetCtx[] = [];
    const combinedAllMids: Record<string, string> = {};
    let latestDexResults = usdcFilteredDexDataResults;

    this.#mergeDexResultsInto(
      usdcFilteredDexDataResults,
      combinedUniverse,
      combinedAssetCtxs,
      combinedAllMids,
    );

    if (combinedUniverse.length === 0) {
      combinedUniverse.length = 0;
      combinedAssetCtxs.length = 0;
      for (const key of Object.keys(combinedAllMids)) {
        delete combinedAllMids[key];
      }

      const retryDelayMs = 2000;
      this.#deps.debugLogger.log(
        `[getMarketDataWithPrices] All DEXs returned empty, retrying in ${retryDelayMs}ms`,
      );
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));

      const retryResults = await Promise.all(
        enabledDexs.map((dex) =>
          this.#fetchSingleDexFresh(infoClient, dex, lifecycleGeneration),
        ),
      );
      const usdcFilteredRetryResults =
        await this.#excludeNonUsdcCollateralResults(retryResults);

      this.#mergeDexResultsInto(
        usdcFilteredRetryResults,
        combinedUniverse,
        combinedAssetCtxs,
        combinedAllMids,
      );

      latestDexResults = usdcFilteredRetryResults;

      if (combinedUniverse.length === 0) {
        const failedDexs = retryResults
          .filter((result) => !result.success)
          .map((result) => result.dex ?? 'main');
        const succeededDexs = retryResults
          .filter((result) => result.success)
          .map((result) => result.dex ?? 'main');
        const failedDetails = retryResults
          .filter((result) => result.errorMessage)
          .map(
            (result) =>
              `${result.dex ?? 'main'}:${result.failedStep ?? 'unknown'}:${
                result.errorMessage
              }`,
          );
        const staleMarketData = this.#getStaleMarketDataSnapshot();

        if (staleMarketData) {
          this.#deps.debugLogger.log(
            '[getMarketDataWithPrices] Returning stale cached market data after retry failure',
            {
              failedDexs,
              failedDetails,
              cachedAt:
                this.#cachedMarketDataWithPrices?.timestamp ?? Date.now(),
            },
          );
          return staleMarketData;
        }

        const wsState = this.#clientService.getConnectionState();
        throw new Error(
          `Failed to fetch market data - no markets available (enabledDexs=${enabledDexs.length}, failed=[${failedDexs.join(',')}], succeeded=[${succeededDexs.join(',')}], wsState=${wsState}, details=[${failedDetails.join(';')}])`,
        );
      }

      this.#deps.debugLogger.log('[getMarketDataWithPrices] Retry succeeded', {
        marketCount: combinedUniverse.length,
      });
    }

    const partialFailures = latestDexResults.filter(
      (result) => result.errorMessage,
    );
    if (partialFailures.length > 0) {
      this.#deps.debugLogger.log(
        'Market data fetch completed with partial per-DEX failures',
        {
          failures: partialFailures.map(
            (result) =>
              `${result.dex ?? 'main'}:${result.failedStep ?? 'unknown'}:${
                result.errorMessage
              }`,
          ),
        },
      );
    }

    this.#deps.debugLogger.log(
      'HyperLiquidProvider: Aggregated market data from all DEXs',
      {
        dexCount: enabledDexs.length,
        totalMarkets: combinedUniverse.length,
        mainDexMarkets: latestDexResults[0]?.meta?.universe?.length ?? 0,
        hip3Markets:
          combinedUniverse.length -
          (latestDexResults[0]?.meta?.universe?.length ?? 0),
      },
    );

    // Keep this diagnostic bounded. Logging every price stalls React Native
    // DevTools and other CDP clients when thousands of spot keys are present.
    const allMidEntries = Object.entries(combinedAllMids);
    const hip3Entries = allMidEntries.filter(([key]) => key.includes(':'));
    this.#deps.debugLogger.log('Combined allMids price data:', {
      totalKeys: allMidEntries.length,
      hip3Keys: hip3Entries.length,
      keySample: allMidEntries.slice(0, 5).map(([key]) => key),
      hip3KeySample: hip3Entries.slice(0, 5).map(([key]) => key),
      samplePrices: Object.fromEntries(allMidEntries.slice(0, 5)),
    });

    // Transform to UI-friendly format using standalone utility
    const transformedMarketData = transformMarketData(
      {
        universe: combinedUniverse,
        assetCtxs: combinedAssetCtxs,
        allMids: combinedAllMids,
      },
      this.#deps.marketDataFormatters,
      HIP3_ASSET_MARKET_TYPES,
      HYPERLIQUID_ASSET_NAMES,
    );
    if (
      !this.#isCacheWriteLifecycleCurrent(
        lifecycleGeneration,
        'Market data cache write',
      )
    ) {
      return transformedMarketData;
    }
    return this.#cacheFreshMarketDataSnapshot(
      transformedMarketData,
      latestDexResults,
    );
  }

  /**
   * Validate deposit parameters according to HyperLiquid-specific rules
   * This method enforces protocol-specific requirements like minimum amounts
   *
   * @param params - The operation parameters.
   * @returns A promise that resolves to the result.
   */
  async validateDeposit(
    params: DepositParams,
  ): Promise<{ isValid: boolean; error?: string }> {
    return validateDepositParams({
      amount: params.amount,
      assetId: params.assetId,
      isTestnet: this.#clientService.isTestnetMode(),
    });
  }

  /**
   * Validate order parameters according to HyperLiquid-specific rules
   * This includes minimum order sizes, leverage limits, and other protocol requirements
   *
   * @param params - The operation parameters.
   * @returns A promise that resolves to the result.
   */
  async validateOrder(
    params: OrderParams,
  ): Promise<{ isValid: boolean; error?: string }> {
    try {
      if (params.expectedScaleLadder !== undefined) {
        return {
          isValid: false,
          error: PERPS_ERROR_CODES.ORDER_SCALE_PREVIEW_STALE,
        };
      }
      // Basic parameter validation
      const basicValidation = validateOrderParams({
        coin: params.symbol,
        size: params.size,
        price: params.price,
        orderType: params.orderType,
        triggerPrice: params.triggerPrice,
        takeProfitPrice: params.takeProfitPrice,
        stopLossPrice: params.stopLossPrice,
        takeProfitSize: params.takeProfitSize,
        stopLossSize: params.stopLossSize,
        tpslLinkage: params.tpslLinkage,
        grouping: params.grouping,
        timeInForce: params.timeInForce,
        clientOrderId: params.clientOrderId,
        ...pickStrategyParams(params),
      });
      if (!basicValidation.isValid) {
        return basicValidation;
      }

      if (
        params.currentPrice !== undefined &&
        !Number.isFinite(params.currentPrice)
      ) {
        return {
          isValid: false,
          error: PERPS_ERROR_CODES.ORDER_PRICE_POSITIVE,
        };
      }

      // Leverage 0 and NaN are falsy, so they must be refused explicitly
      // rather than skipping the range check below.
      if (
        params.leverage !== undefined &&
        !(Number.isFinite(params.leverage) && params.leverage >= 1)
      ) {
        return {
          isValid: false,
          error: PERPS_ERROR_CODES.ORDER_LEVERAGE_INVALID,
        };
      }
      const coinSize = params.size ? parseFloat(params.size) : undefined;
      const usdSize = params.usdAmount
        ? parseFloat(params.usdAmount)
        : undefined;
      // USD sizing still consumes the caller's coin size as a reduce-only cap.
      if (
        (usdSize !== undefined &&
          !(Number.isFinite(usdSize) && usdSize >= 0)) ||
        (coinSize !== undefined &&
          !(Number.isFinite(coinSize) && coinSize >= 0)) ||
        (params.reduceOnly === true &&
          usdSize !== undefined &&
          usdSize > 0 &&
          coinSize === 0)
      ) {
        return { isValid: false, error: PERPS_ERROR_CODES.ORDER_SIZE_POSITIVE };
      }

      if (params.marginMode !== undefined) {
        if (params.marginMode !== 'cross' && params.marginMode !== 'isolated') {
          return {
            isValid: false,
            error: PERPS_ERROR_CODES.ORDER_MARGIN_MODE_INVALID,
          };
        }
        const { dex: dexName } = parseAssetName(params.symbol);
        const meta = await this.#getCachedMeta({ dexName });
        const assetInfo = meta.universe.find(
          (asset) => asset.name === params.symbol,
        );
        if (!assetInfo) {
          return {
            isValid: false,
            error: PERPS_ERROR_CODES.ORDER_MARGIN_MODE_UNSUPPORTED,
          };
        }
        await this.#validateMarginMode(params, assetInfo);
      }

      // Check minimum order size using consistent defaults (matching useMinimumOrderAmount hook)
      // Note: For full validation with market-specific limits, use async methods
      const minimumOrderSize = this.#clientService.isTestnetMode()
        ? TRADING_DEFAULTS.amount.testnet
        : TRADING_DEFAULTS.amount.mainnet;

      // Skip USD validation and minimum check for full closes (100% position close)
      if (params.reduceOnly && params.isFullClose) {
        this.#deps.debugLogger.log(
          'Full close detected: skipping USD validation and $10 minimum',
        );
      } else {
        // Calculate order value in USD for minimum validation
        let orderValueUSD: number;

        if (params.usdAmount) {
          // Preferred: Use provided USD amount (source of truth, no rounding loss)
          orderValueUSD = parseFloat(params.usdAmount);

          this.#deps.debugLogger.log(
            'Validating USD amount (source of truth):',
            {
              usdAmount: orderValueUSD,
              minimumRequired: minimumOrderSize,
            },
          );
        } else {
          // Fallback: Calculate from size × price
          const size = parseFloat(params.size || '0');
          let priceForValidation = params.currentPrice;

          // For limit-executing orders without currentPrice, use limit price as
          // fallback (plain limit, stop_limit, take_profit_limit)
          if (
            !priceForValidation &&
            params.price &&
            isLimitExecutionOrderType(params.orderType)
          ) {
            priceForValidation = parseFloat(params.price);
            this.#deps.debugLogger.log(
              'Using limit price for order validation (limit order):',
              {
                size,
                limitPrice: priceForValidation,
              },
            );
          }

          // Market-executing trigger orders (stop_market, take_profit_market)
          // have no limit price; the trigger price is the best notional estimate.
          if (
            !priceForValidation &&
            params.triggerPrice &&
            isTriggerOrderType(params.orderType)
          ) {
            priceForValidation = parseFloat(params.triggerPrice);
            this.#deps.debugLogger.log(
              'Using trigger price for order validation (trigger order):',
              {
                size,
                triggerPrice: priceForValidation,
                orderType: params.orderType,
              },
            );
          }

          if (!priceForValidation) {
            return {
              isValid: false,
              error: PERPS_ERROR_CODES.ORDER_PRICE_REQUIRED,
            };
          }

          orderValueUSD = size * priceForValidation;

          this.#deps.debugLogger.log('Validating calculated USD from size:', {
            size,
            price: priceForValidation,
            calculatedUsd: orderValueUSD,
            minimumRequired: minimumOrderSize,
          });
        }

        if (!Number.isFinite(orderValueUSD)) {
          return {
            isValid: false,
            error: PERPS_ERROR_CODES.ORDER_MAX_VALUE_EXCEEDED,
          };
        }

        // Validate minimum order size
        if (orderValueUSD < minimumOrderSize) {
          return {
            isValid: false,
            error: PERPS_ERROR_CODES.ORDER_SIZE_MIN,
          };
        }

        // A strategy placement's total clearing the per-order minimum does not
        // mean the orders it expands into will.
        const strategyMinimum = validateStrategyNotional({
          orderType: params.orderType,
          orderValueUSD,
        });
        if (!strategyMinimum.isValid) {
          return strategyMinimum;
        }
      }

      // Asset-specific leverage validation
      if (params.leverage !== undefined) {
        try {
          const maxLeverage = await this.getMaxLeverage(params.symbol);
          if (params.leverage < 1 || params.leverage > maxLeverage) {
            return {
              isValid: false,
              error: PERPS_ERROR_CODES.ORDER_LEVERAGE_INVALID,
            };
          }
        } catch (error) {
          // Log the error before falling back
          this.#deps.debugLogger.log(
            'Failed to get max leverage for symbol',
            error,
          );
          // If we can't get max leverage, use the default as fallback
          const defaultMaxLeverage = PERPS_CONSTANTS.DefaultMaxLeverage;
          if (params.leverage < 1 || params.leverage > defaultMaxLeverage) {
            return {
              isValid: false,
              error: PERPS_ERROR_CODES.ORDER_LEVERAGE_INVALID,
            };
          }
        }
      }

      // Check if order leverage meets existing position requirement (HyperLiquid protocol constraint)
      if (
        params.leverage &&
        params.existingPositionLeverage &&
        params.leverage < params.existingPositionLeverage
      ) {
        return {
          isValid: false,
          error: PERPS_ERROR_CODES.ORDER_LEVERAGE_BELOW_POSITION,
        };
      }

      // Validate order value against max limits
      if (params.currentPrice && params.leverage) {
        try {
          const maxLeverage = await this.getMaxLeverage(params.symbol);

          const maxOrderValue = getMaxOrderValue(maxLeverage, params.orderType);
          const orderValue = parseFloat(params.size) * params.currentPrice;

          if (orderValue > maxOrderValue) {
            return {
              isValid: false,
              error: PERPS_ERROR_CODES.ORDER_MAX_VALUE_EXCEEDED,
            };
          }
        } catch (error) {
          this.#deps.debugLogger.log(
            'Failed to validate max order value',
            error,
          );
          // Continue without max order validation if we can't get leverage
        }
      }

      return { isValid: true };
    } catch (error) {
      return {
        isValid: false,
        error:
          error instanceof Error
            ? error.message
            : PERPS_ERROR_CODES.UNKNOWN_ERROR,
      };
    }
  }

  /**
   * Validate close position parameters according to HyperLiquid-specific rules
   * Note: Full validation including remaining position size requires position data
   * which should be passed from the UI layer
   *
   * @param params - The operation parameters.
   * @returns A promise that resolves to the result.
   */
  async validateClosePosition(
    params: ClosePositionParams,
  ): Promise<{ isValid: boolean; error?: string }> {
    try {
      // Basic validation
      if (!params.symbol) {
        return {
          isValid: false,
          error: PERPS_ERROR_CODES.ORDER_COIN_REQUIRED,
        };
      }

      // If closing with limit order, must have price
      if (params.orderType === 'limit' && !params.price) {
        return {
          isValid: false,
          error: PERPS_ERROR_CODES.ORDER_LIMIT_PRICE_REQUIRED,
        };
      }

      // Determine minimum order size (needed for precedence logic)
      const minimumOrderSize = this.#clientService.isTestnetMode()
        ? TRADING_DEFAULTS.amount.testnet
        : TRADING_DEFAULTS.amount.mainnet;

      // Validate close size & minimum only if size provided (partial close)
      if (params.size) {
        const closeSize = parseFloat(params.size);
        const price = params.currentPrice
          ? parseFloat(params.currentPrice.toString())
          : undefined;
        const orderValueUSD =
          price && !isNaN(closeSize) ? closeSize * price : undefined;

        // Precedence rule: if size <= 0 treat as minimum_amount failure (more actionable)
        if (isNaN(closeSize) || closeSize <= 0) {
          return {
            isValid: false,
            error: PERPS_ERROR_CODES.ORDER_SIZE_MIN,
          };
        }

        // Enforce minimum order value for partial closes when price known
        if (orderValueUSD !== undefined && orderValueUSD < minimumOrderSize) {
          return {
            isValid: false,
            error: PERPS_ERROR_CODES.ORDER_SIZE_MIN,
          };
        }

        // Note: Remaining position validation stays in UI layer.
      }
      // Full closes (size undefined) bypass minimum check by design
      // Note: For full closes (when size is undefined), there is no minimum
      // This allows users to close positions worth less than $10 completely

      return { isValid: true };
    } catch (error) {
      return {
        isValid: false,
        error:
          error instanceof Error
            ? error.message
            : PERPS_ERROR_CODES.UNKNOWN_ERROR,
      };
    }
  }

  /**
   * Validate withdrawal parameters - placeholder for future implementation
   *
   * @param _params - The unused operation parameters.
   * @returns A promise that resolves to the result.
   */
  async validateWithdrawal(
    _params: WithdrawParams,
  ): Promise<{ isValid: boolean; error?: string }> {
    // Placeholder - to be implemented when needed
    return { isValid: true };
  }

  /**
   * Withdraw funds from HyperLiquid trading account
   *
   * This initiates a withdrawal request via HyperLiquid's API (withdraw3 endpoint).
   *
   * HyperLiquid Bridge Process:
   * - Funds are immediately deducted from L1 balance on HyperLiquid
   * - Validators sign the withdrawal (2/3 of staking power required)
   * - Bridge contract on destination chain processes the withdrawal
   * - After dispute period, USDC is sent to destination address
   * - Total time: ~5 minutes
   * - Fee: 1 USDC (covers Arbitrum gas costs)
   * - No ETH required from user
   *
   * Note: Withdrawals won't appear as incoming transactions until the
   * finalization phase completes (~5 minutes after initiation)
   *
   * @param params Withdrawal parameters
   * @returns Result with txHash (HyperLiquid internal) and withdrawal ID
   */
  async withdraw(params: WithdrawParams): Promise<WithdrawResult> {
    let accountContext: AccountSupportContext | undefined;
    try {
      this.#deps.debugLogger.log('HyperLiquidProvider: STARTING WITHDRAWAL', {
        params,
        timestamp: new Date().toISOString(),
        assetId: params.assetId,
        amount: params.amount,
        destination: params.destination,
        isTestnet: this.#clientService.isTestnetMode(),
      });

      // Step 1: Validate withdrawal parameters
      this.#deps.debugLogger.log('HyperLiquidProvider: VALIDATING PARAMETERS');
      const validation = validateWithdrawalParams(params);
      if (!validation.isValid) {
        this.#deps.debugLogger.log(
          '❌ HyperLiquidProvider: PARAMETER VALIDATION FAILED',
          {
            error: validation.error,
            params,
            validationResult: validation,
          },
        );
        throw new Error(validation.error);
      }
      this.#deps.debugLogger.log('HyperLiquidProvider: PARAMETERS VALIDATED');

      // Step 2: Get supported withdrawal routes and validate asset
      this.#deps.debugLogger.log('HyperLiquidProvider: CHECKING ASSET SUPPORT');
      const supportedRoutes = this.getWithdrawalRoutes();
      this.#deps.debugLogger.log(
        'HyperLiquidProvider: SUPPORTED WITHDRAWAL ROUTES',
        {
          routeCount: supportedRoutes.length,
          routes: supportedRoutes.map((route) => ({
            assetId: route.assetId,
            chainId: route.chainId,
            contractAddress: route.contractAddress,
          })),
        },
      );

      // This check is already done in validateWithdrawalParams, but TypeScript needs explicit check
      if (!params.assetId) {
        this.#deps.debugLogger.log('HyperLiquidProvider: MISSING ASSET ID', {
          error: PERPS_ERROR_CODES.WITHDRAW_ASSET_ID_REQUIRED,
          params,
        });
        throw new Error(PERPS_ERROR_CODES.WITHDRAW_ASSET_ID_REQUIRED);
      }

      const assetValidation = validateAssetSupport(
        params.assetId,
        supportedRoutes,
      );
      if (!assetValidation.isValid) {
        this.#deps.debugLogger.log(
          '❌ HyperLiquidProvider: ASSET NOT SUPPORTED',
          {
            error: assetValidation.error,
            assetId: params.assetId,
            supportedAssets: supportedRoutes.map((route) => route.assetId),
          },
        );
        throw new Error(assetValidation.error);
      }
      this.#deps.debugLogger.log('HyperLiquidProvider: ASSET SUPPORTED', {
        assetId: params.assetId,
      });

      const lifecycleGeneration = this.#lifecycleGeneration;
      const network = this.#clientService.isTestnetMode()
        ? 'testnet'
        : 'mainnet';
      const userAddress = await this.#walletService.getUserAddressWithDefault();
      accountContext = {
        lifecycleGeneration,
        network,
        userAddress,
      };

      // Step 3: Determine destination address
      this.#deps.debugLogger.log(
        'HyperLiquidProvider: DETERMINING DESTINATION ADDRESS',
      );
      let destination: Hex;
      if (params.destination) {
        destination = params.destination;
        this.#deps.debugLogger.log(
          'HyperLiquidProvider: USING PROVIDED DESTINATION',
          {
            destination,
          },
        );
      } else {
        destination = userAddress;
        this.#deps.debugLogger.log(
          'HyperLiquidProvider: USING USER WALLET ADDRESS',
          {
            destination,
          },
        );
      }

      // Step 4: Ensure client is ready
      this.#deps.debugLogger.log('HyperLiquidProvider: ENSURING CLIENT READY');
      await this.#ensureReady();
      accountContext = await this.#assertAccountSupported(accountContext);
      await this.#ensureUnifiedAccountEnabled({
        allowUserSigning: true,
        accountContext,
      });
      await this.#assertNoKnownUnsupportedAccount(accountContext, 'Withdrawal');
      const exchangeClient = this.#getAccountGuardedExchangeClient(
        accountContext,
        'Withdrawal dispatch',
      );
      this.#deps.debugLogger.log('HyperLiquidProvider: CLIENT READY');

      // Step 5: Validate amount against account balance
      this.#deps.debugLogger.log(
        'HyperLiquidProvider: CHECKING ACCOUNT BALANCE',
      );
      const accountState = await this.getAccountState();
      const withdrawableBalance = parseFloat(accountState.withdrawableBalance);
      this.#deps.debugLogger.log('HyperLiquidProvider: ACCOUNT BALANCE', {
        withdrawableBalance,
        spendableBalance: accountState.spendableBalance,
        totalBalance: accountState.totalBalance,
        marginUsed: accountState.marginUsed,
        unrealizedPnl: accountState.unrealizedPnl,
      });

      // This check is already done in validateWithdrawalParams, but TypeScript needs explicit check
      if (!params.amount) {
        this.#deps.debugLogger.log('HyperLiquidProvider: MISSING AMOUNT', {
          error: PERPS_ERROR_CODES.WITHDRAW_AMOUNT_REQUIRED,
          params,
        });
        throw new Error(PERPS_ERROR_CODES.WITHDRAW_AMOUNT_REQUIRED);
      }

      const withdrawAmount = parseFloat(params.amount);
      this.#deps.debugLogger.log('HyperLiquidProvider: WITHDRAWAL AMOUNT', {
        requestedAmount: withdrawAmount,
        withdrawableBalance,
        sufficientBalance: withdrawAmount <= withdrawableBalance,
      });

      // Validate against withdrawableBalance — the mode-aware cap.
      // No spot sweep: withdrawableBalance already reflects what withdraw3
      // can pull. In Unified mode HL handles cross-wallet internally; in
      // Standard mode spot is not withdrawable via perps.
      const balanceValidation = validateBalance(
        withdrawAmount,
        withdrawableBalance,
      );
      if (!balanceValidation.isValid) {
        this.#deps.debugLogger.log(
          'HyperLiquidProvider: INSUFFICIENT BALANCE',
          {
            error: balanceValidation.error,
            requestedAmount: withdrawAmount,
            withdrawableBalance,
            difference: withdrawAmount - withdrawableBalance,
          },
        );
        throw new Error(balanceValidation.error);
      }
      this.#deps.debugLogger.log('✅ HyperLiquidProvider: BALANCE SUFFICIENT');

      // Step 6: Execute withdrawal via HyperLiquid SDK (API call)
      this.#deps.debugLogger.log('HyperLiquidProvider: CALLING WITHDRAW3 API', {
        destination,
        amount: params.amount,
        endpoint: 'withdraw3',
        timestamp: new Date().toISOString(),
      });

      await this.#assertNoKnownUnsupportedAccount(accountContext, 'Withdrawal');
      const result = await exchangeClient.withdraw3({
        destination,
        amount: params.amount,
      });

      this.#deps.debugLogger.log(
        'HyperLiquidProvider: WITHDRAW3 API RESPONSE',
        {
          status: result.status,
          response: result,
          timestamp: new Date().toISOString(),
        },
      );

      if (result.status === 'ok') {
        this.#deps.debugLogger.log(
          'HyperLiquidProvider: WITHDRAWAL SUBMITTED SUCCESSFULLY',
          {
            destination,
            amount: params.amount,
            assetId: params.assetId,
            status: result.status,
          },
        );

        const now = Date.now();
        const withdrawalId = `hl_${uuidv4()}`;

        return {
          success: true,
          withdrawalId,
          estimatedArrivalTime: now + 5 * 60 * 1000, // HyperLiquid typically takes ~5 minutes
          // Don't set txHash if we don't have a real transaction hash
          // HyperLiquid's withdraw3 API doesn't return a transaction hash immediately
        };
      }

      const rejection = new Error(
        `Withdrawal failed: ${JSON.stringify(result)}`,
      );
      this.#recordUnsupportedAccountFromError(rejection, accountContext);
      this.#deps.debugLogger.log('HyperLiquidProvider: WITHDRAWAL FAILED', {
        error: rejection.message,
        status: result.status,
        response: result,
        params,
      });
      // A venue status rejection is an expected result, not an exception to
      // report. Preserve the diagnostic for debugging and normalize for clients.
      return createErrorResult(rejection, { success: false });
    } catch (error) {
      if (accountContext) {
        this.#recordUnsupportedAccountFromError(error, accountContext);
      }
      this.#deps.debugLogger.log('HyperLiquidProvider: WITHDRAWAL EXCEPTION', {
        error: ensureError(error, 'HyperLiquidProvider.initiateWithdrawal')
          .message,
        params,
        timestamp: new Date().toISOString(),
      });
      const mappedError = await this.#reportWriteError(
        error,
        'withdraw',
        {
          assetId: params.assetId,
          amount: params.amount,
          destination: params.destination,
        },
        {
          operation: PERPS_ERROR_OPERATION.FinancialOperations,
          action: PERPS_ERROR_ACTION.FinancialWithdrawal,
        },
      );
      return createErrorResult(mappedError, { success: false });
    }
  }

  /**
   * Transfer USDC collateral between DEXs (main ↔ HIP-3)
   *
   * Verified working on mainnet via Phantom wallet testing (10/15/2025).
   * See docs/perps/HIP-3-IMPLEMENTATION.md for complete transaction flow.
   *
   * @param params - Transfer parameters
   * @param params.sourceDex - Source DEX name ('' = main, 'xyz' = HIP-3)
   * @param params.destinationDex - Destination DEX name ('' = main, 'xyz' = HIP-3)
   * @param params.amount - USDC amount to transfer
   * @returns Transfer result with success status and transaction hash
   * @example
   * // Transfer 10 USDC from main DEX to xyz HIP-3 DEX
   * await transferBetweenDexs({
   *   sourceDex: '',
   *   destinationDex: 'xyz',
   *   amount: '10'
   * });
   */
  async transferBetweenDexs(
    params: TransferBetweenDexsParams,
  ): Promise<TransferBetweenDexsResult> {
    return await this.#transferBetweenDexs(params);
  }

  /**
   * Transfer collateral with an optional context captured by a parent action.
   *
   * @param params - Transfer parameters.
   * @param expectedContext - Context captured by the parent action.
   * @param allowStaleLifecycle - Whether a compensating cleanup may run after
   * provider teardown while the address and network remain unchanged.
   * @returns The transfer result.
   */
  async #transferBetweenDexs(
    params: TransferBetweenDexsParams,
    expectedContext?: AccountSupportContext,
    allowStaleLifecycle = false,
  ): Promise<TransferBetweenDexsResult> {
    let accountContext: AccountSupportContext | undefined;
    try {
      this.#deps.debugLogger.log('HyperLiquidProvider: STARTING DEX TRANSFER', {
        params,
        timestamp: new Date().toISOString(),
      });

      // Validate parameters
      if (!params.amount || parseFloat(params.amount) <= 0) {
        throw new Error('Transfer amount must be greater than 0');
      }

      if (params.sourceDex === params.destinationDex) {
        throw new Error('Source and destination DEX must be different');
      }

      if (allowStaleLifecycle) {
        if (!expectedContext) {
          throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
        }
        accountContext = expectedContext;
        await this.#assertRollbackAccountWritable(accountContext);
      } else {
        // Ensure client ready
        await this.#ensureReady();
        accountContext = await this.#assertAccountSupported(expectedContext);
      }
      const transferAccountContext = accountContext;
      const { userAddress } = accountContext;
      this.#deps.debugLogger.log('HyperLiquidProvider: USER ADDRESS', {
        userAddress,
      });
      // Execute transfer using SDK sendAsset()
      // Note: SDK docs say "testnet-only" but it works on mainnet (verified via Phantom)
      this.#deps.debugLogger.log(
        'HyperLiquidProvider: CALLING SEND_ASSET API',
        {
          sourceDex: params.sourceDex || '(main)',
          destinationDex: params.destinationDex || '(main)',
          amount: params.amount,
        },
      );

      const token = await this.#getUsdcTokenId();
      if (allowStaleLifecycle) {
        await this.#assertRollbackAccountWritable(accountContext);
      } else {
        await this.#assertNoKnownUnsupportedAccount(
          accountContext,
          'DEX transfer',
        );
      }
      const exchangeClient = allowStaleLifecycle
        ? this.#getRollbackExchangeClient(transferAccountContext)
        : this.#getAccountGuardedExchangeClient(
            transferAccountContext,
            'DEX transfer dispatch',
          );
      const result = await exchangeClient.sendAsset({
        destination: userAddress,
        sourceDex: params.sourceDex,
        destinationDex: params.destinationDex,
        token,
        amount: params.amount,
      });

      this.#deps.debugLogger.log('HyperLiquidProvider: SEND_ASSET RESPONSE', {
        status: result.status,
        timestamp: new Date().toISOString(),
      });

      if (result.status === 'ok') {
        this.#deps.debugLogger.log(
          '✅ HyperLiquidProvider: TRANSFER SUCCESSFUL',
        );
        return {
          success: true,
          // Note: sendAsset doesn't return txHash in response
          // User can verify transfer in explorer by timestamp
        };
      }

      if (
        this.#recordUnsupportedAccountFromError(
          new Error(`DEX transfer failed: ${JSON.stringify(result)}`),
          accountContext,
        )
      ) {
        throw new Error(PERPS_ERROR_CODES.EXCHANGE_MULTI_SIG_REQUIRED);
      }
      throw new Error(PERPS_ERROR_CODES.TRANSFER_FAILED, {
        cause: new Error(`DEX transfer failed: ${JSON.stringify(result)}`),
      });
    } catch (error) {
      if (accountContext) {
        this.#recordUnsupportedAccountFromError(error, accountContext);
      }
      const mappedError = await this.#reportWriteError(
        error,
        'transferBetweenDexs',
        {
          sourceDex: params.sourceDex,
          destinationDex: params.destinationDex,
        },
        {
          operation: PERPS_ERROR_OPERATION.FinancialOperations,
        },
      );
      this.#deps.debugLogger.log('❌ HyperLiquidProvider: TRANSFER FAILED', {
        error: mappedError.message,
        params,
      });
      return createErrorResult(mappedError, { success: false });
    }
  }

  /**
   * Transfer collateral using a context captured by a parent action.
   *
   * @param params - Transfer parameters.
   * @param accountContext - Original action context for the transfer.
   * @returns The transfer result.
   */
  async #transferBetweenDexsForContext(
    params: TransferBetweenDexsParams,
    accountContext: AccountSupportContext,
  ): Promise<TransferBetweenDexsResult> {
    return await this.#transferBetweenDexs(params, accountContext);
  }

  /**
   * Return collateral for a completed action after teardown, provided the
   * selected address and network still own the captured context.
   *
   * @param params - Transfer parameters.
   * @param accountContext - Original action context for the cleanup.
   * @returns The transfer result.
   */
  async #transferBetweenDexsForCleanup(
    params: TransferBetweenDexsParams,
    accountContext: AccountSupportContext,
  ): Promise<TransferBetweenDexsResult> {
    return await this.#transferBetweenDexs(params, accountContext, true);
  }

  /**
   * Subscribe to live price updates
   *
   * @param params - The operation parameters.
   * @returns A cleanup function to remove the subscription.
   */
  subscribeToPrices(params: SubscribePricesParams): () => void {
    // Handle async subscription service by immediately returning cleanup function
    // The subscription service will load correct funding rates before any callbacks
    let unsubscribe: (() => void) | undefined;
    let cancelled = false;

    this.#subscriptionService
      .subscribeToPrices(params)
      .then((unsub) => {
        // If cleanup was called before subscription completed, immediately unsubscribe
        if (cancelled) {
          unsub();
        } else {
          unsubscribe = unsub;
        }
        return;
      })
      .catch((error) => {
        const safeError = ensureError(
          error,
          'HyperLiquidProvider.subscribeToPrices',
        );
        this.#deps.logger.error(
          safeError,
          this.#getErrorContext('subscribeToPrices', {
            symbols: params.symbols,
          }),
        );
        if (!cancelled) {
          params.onError?.(safeError);
        }
        return;
      });

    return () => {
      cancelled = true;
      if (unsubscribe) {
        unsubscribe();
      }
    };
  }

  /**
   * Subscribe to live position updates
   *
   * @param params - The operation parameters.
   * @returns A cleanup function to remove the subscription.
   */
  subscribeToPositions(params: SubscribePositionsParams): () => void {
    return this.#subscriptionService.subscribeToPositions(params);
  }

  /**
   * Subscribe to live order fill updates
   *
   * @param params - The operation parameters.
   * @returns A cleanup function to remove the subscription.
   */
  subscribeToOrderFills(params: SubscribeOrderFillsParams): () => void {
    return this.#subscriptionService.subscribeToOrderFills(params);
  }

  /**
   * Stream TWAP lifecycle updates from the venue's own push channels: schedule
   * state from `userTwapHistory` and slice fills from `userTwapSliceFills`.
   *
   * @param params - Subscription parameters including callback and account ID.
   * @returns A cleanup function to unsubscribe from TWAP updates.
   */
  subscribeToTwapOrders(params: SubscribeTwapOrdersParams): () => void {
    return this.#subscriptionService.subscribeToTwapOrders({
      ...params,
      adapt: {
        sliceFills: (sliceFills) =>
          sliceFills.map((entry) => ({
            orderId: entry.twapId.toString(),
            fill: adaptTwapOrderFill(entry),
          })),
        history: (history) => {
          const now = Date.now();
          const ordersById = new Map<string, TwapOrder>();
          for (const historyEntry of history) {
            const order = this.#adaptTwapOrder({
              historyEntry,
              sliceFills: [],
              now,
            });
            if (!order) {
              continue;
            }
            const existing = ordersById.get(order.orderId);
            if (!existing || supersedesTwapOrder(order, existing)) {
              ordersById.set(order.orderId, order);
            }
          }
          const orders = [...ordersById.values()].sort(
            (left, right) => right.startedAt - left.startedAt,
          );

          // A streamed terminal schedule must reclaim HIP-3 collateral the same
          // way a polled read does, or a consumer that replaced polling with
          // this subscription strands manually transferred collateral. The
          // listener is synchronous, so this runs detached and logs its own
          // failures rather than rejecting into the stream.
          this.#rebalanceStreamedTerminalTwaps(orders, params.accountId);

          return orders;
        },
      },
    });
  }

  /**
   * Reclaim HIP-3 collateral for terminal schedules seen on the TWAP stream.
   *
   * `getTwapOrders()` does this on every read; without the same call here a
   * consumer that replaced polling with the subscription would strand
   * manually transferred collateral. Detached on purpose: the stream listener
   * is synchronous and must not reject.
   *
   * @param orders - Schedules from the latest stream push.
   * @param accountId - Optional CAIP account ID the subscription is scoped to.
   */
  #rebalanceStreamedTerminalTwaps(
    orders: TwapOrder[],
    accountId?: CaipAccountId,
  ): void {
    if (orders.every((order) => order.status === 'active')) {
      return;
    }

    // Resolve the address from the push's own scope before detaching. Left
    // inside the microtask it would resolve at run time, so an account switch
    // racing a terminal push would key the reclaim to the newly selected
    // account and silently skip the schedule it was meant to settle.
    const userAddressPromise =
      this.#walletService.getUserAddressWithDefault(accountId);
    // Capture the network with the address, not after awaiting it: a network
    // toggle while resolution is pending would key the reclaim to the opposite
    // network and skip the terminal schedule.
    const network = this.#clientService.isTestnetMode() ? 'testnet' : 'mainnet';

    (async (): Promise<void> => {
      const userAddress = await userAddressPromise;
      await this.#rebalanceTerminalHip3Twaps(orders, {
        network,
        userAddress,
      });
    })().catch((error) => {
      this.#deps.debugLogger.log('TWAP stream HIP-3 rebalance failed', {
        error: ensureError(error, 'HyperLiquidProvider.subscribeToTwapOrders')
          .message,
      });
    });
  }

  /**
   * Subscribe to live order updates
   *
   * @param params - The operation parameters.
   * @returns A cleanup function to remove the subscription.
   */
  subscribeToOrders(params: SubscribeOrdersParams): () => void {
    return this.#subscriptionService.subscribeToOrders(params);
  }

  /**
   * Subscribe to live account updates
   *
   * @param params - The operation parameters.
   * @returns A cleanup function to remove the subscription.
   */
  subscribeToAccount(params: SubscribeAccountParams): () => void {
    return this.#subscriptionService.subscribeToAccount(params);
  }

  /**
   * Subscribe to open interest cap updates
   * Zero additional overhead - data extracted from existing webData3 subscription
   *
   * @param params - The operation parameters.
   * @returns A cleanup function to remove the subscription.
   */
  subscribeToOICaps(params: SubscribeOICapsParams): () => void {
    return this.#subscriptionService.subscribeToOICaps(params);
  }

  /**
   * Subscribe to full order book updates with multiple depth levels
   * Creates a dedicated L2Book subscription for real-time order book data
   *
   * @param params - The operation parameters.
   * @returns A cleanup function to remove the subscription.
   */
  subscribeToOrderBook(params: SubscribeOrderBookParams): () => void {
    return this.#subscriptionService.subscribeToOrderBook(params);
  }

  /**
   * Stream one market's available to trade from the venue's
   * `activeAssetData`, whose `availableToTrade` is `[buy, sell]` in USD.
   * Values are passed through as the venue reports them.
   *
   * @param params - Market, optional account, callback and error handler.
   * @returns A cleanup function to unsubscribe.
   */
  subscribeToAvailableToTrade(
    params: SubscribeAvailableToTradeParams,
  ): () => void {
    const { symbol, accountId, callback, onError } = params;
    return this.#subscriptionService.subscribeToActiveAssetData({
      symbol,
      accountId,
      onError,
      callback: (data) => {
        const [long, short] = data.availableToTrade;
        callback({ providerId: this.protocolId, symbol, long, short });
      },
    });
  }

  /**
   * Subscribe to live candle updates
   *
   * @param params - The operation parameters.
   * @returns A cleanup function to remove the subscription.
   */
  subscribeToCandles(params: SubscribeCandlesParams): () => void {
    return this.#clientService.subscribeToCandles(params);
  }

  /**
   * Call back when the venue's `assetCtxs` push shows a listing or delisting.
   *
   * @param params - Callback and error handler.
   * @returns A cleanup function to unsubscribe.
   */
  subscribeToMarketChanges(params: SubscribeMarketChangesParams): () => void {
    let stop: (() => void) | undefined;
    let closed = false;
    const open = async (): Promise<void> => {
      await this.#ensureClientsInitialized();
      if (!closed) {
        stop = this.#subscriptionService.subscribeToMarketChanges(params);
      }
    };
    open().catch((error: unknown) => {
      if (!closed) {
        params.onError?.(
          ensureError(error, 'HyperLiquidProvider.subscribeToMarketChanges'),
        );
      }
    });
    return () => {
      closed = true;
      stop?.();
    };
  }

  /**
   * A coin's most recent public trades, newest first. The venue returns its
   * last 10 trades, so `limit` only caps that count.
   *
   * @param params - Coin and optional limit.
   * @returns The trades, newest first.
   */
  async getPublicTrades(params: GetPublicTradesParams): Promise<PublicTrade[]> {
    await this.#ensureClientsInitialized();
    const trades = await this.#clientService.fetchRecentTrades(params.symbol);
    const adapted = adaptPublicTradesFromHyperLiquid(trades, params.symbol);
    return params.limit === undefined
      ? adapted
      : adapted.slice(0, params.limit);
  }

  /**
   * Stream a coin's public trades from the `trades` WebSocket channel. The
   * SDK shares one subscription per coin, so only the listener that opens it
   * may first receive the venue's recent trades. Like `subscribeToCandles`,
   * the stream is not restored after the client service reconnects its
   * WebSocket and `onError` is not called; resubscribe after a reconnect.
   *
   * @param params - Coin, callback and error handler.
   * @returns A cleanup function; safe to call before the stream opens.
   */
  subscribeToPublicTrades(params: SubscribePublicTradesParams): () => void {
    const { symbol, callback, onError } = params;
    let released = false;
    let release: (() => void) | null = null;
    const open = async (): Promise<void> => {
      try {
        await this.#ensureClientsInitialized();
        if (released) {
          return;
        }
        release = this.#clientService.subscribeToTrades({
          symbol,
          callback: (trades) => {
            const adapted = adaptPublicTradesFromHyperLiquid(trades, symbol);
            if (adapted.length > 0) {
              callback(adapted);
            }
          },
          onError,
        });
      } catch (error) {
        if (!released) {
          onError?.(
            ensureError(error, 'HyperLiquidProvider.subscribeToPublicTrades'),
          );
        }
      }
    };
    open().catch(() => {
      // Failures are reported to onError inside open().
    });
    return () => {
      released = true;
      release?.();
      release = null;
    };
  }

  /**
   * Configure live data settings
   *
   * @param config - The configuration object.
   */
  setLiveDataConfig(config: Partial<LiveDataConfig>): void {
    this.#deps.debugLogger.log('Live data config updated:', config);
  }

  /**
   * Toggle testnet mode
   *
   * @returns A promise that resolves to the result.
   */
  async toggleTestnet(): Promise<ToggleTestnetResult> {
    try {
      const newIsTestnet = !this.#clientService.isTestnetMode();
      const disconnectResult = await this.disconnect();
      if (!disconnectResult.success) {
        // The network did not change. Keep the provider eligible for lazy
        // recovery instead of leaving this aborted toggle permanently sticky.
        this.#isDisconnected = false;
        throw new Error(
          disconnectResult.error ??
            'Failed to disconnect before network toggle',
        );
      }

      // Update all services
      this.#clientService.setTestnetMode(newIsTestnet);
      // Invalidate reads that started after disconnect completed but before
      // the clients switched networks.
      this.#lifecycleGeneration += 1;
      this.#leverageWriteLedgers.clear();
      this.#inFlightLeverageWrites.clear();
      this.#leverageFallbackChains.clear();
      this.#walletService.setTestnetMode(newIsTestnet);

      const initializeResult = await this.initialize();
      if (!initializeResult.success) {
        // The network switch is already committed. Leave the provider eligible
        // for lazy initialization so the next operation can retry the failed
        // client setup instead of remaining permanently disconnected.
        this.#isDisconnected = false;
        throw new Error(
          initializeResult.error ?? 'Failed to initialize after network toggle',
        );
      }

      return {
        success: true,
        isTestnet: newIsTestnet,
      };
    } catch (error) {
      return createErrorResult(error, {
        success: false,
        isTestnet: this.#clientService.isTestnetMode(),
      });
    }
  }

  /**
   * Initialize provider (ensures clients are ready)
   *
   * @returns A promise that resolves to the result.
   */
  async initialize(): Promise<InitializeResult> {
    const lifecycleGeneration = this.#lifecycleGeneration;
    try {
      if (this.#disconnectOperationsInFlight > 0) {
        throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
      }
      // Ensure clients are initialized (lazy initialization)
      await this.#ensureClientsInitialized();
      if (
        this.#disconnectOperationsInFlight > 0 ||
        lifecycleGeneration !== this.#lifecycleGeneration
      ) {
        throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
      }
      this.#isDisconnected = false;
      return {
        success: true,
        chainId: getChainId(this.#clientService.isTestnetMode()),
      };
    } catch (error) {
      return createErrorResult(error, { success: false });
    }
  }

  /**
   * Forget every agent resolved through `getAgentSigner`, so the next L1
   * action asks again; an answer still pending is discarded too.
   */
  clearAgentSigners(): void {
    this.#agentSignersGeneration += 1;
    this.#agentSigners.clear();
    // A set or cleared agent changes what validity readers report.
    for (const subscriber of this.#agentValiditySubscribers) {
      subscriber.refresh();
    }
  }

  /**
   * Run the deferred account migration, builder fee and referral setup ahead
   * of the first order. Results are cached, so an already-ready account signs
   * nothing. A referral whose MetaMask code is not ready yet is checked again
   * by the next call rather than by orders.
   *
   * @returns The readiness result described on
   * `PerpsController.prepareTradingWallet`.
   */
  async prepareTradingWallet(): Promise<ReadyToTradeResult> {
    // Nothing can be signed, so run no setup (and log nothing) until it can.
    if (!this.#walletService.isMainAccountSignerReady()) {
      return createNotReadyResult(PERPS_ERROR_CODES.KEYRING_LOCKED);
    }
    try {
      const lifecycleGeneration = this.#lifecycleGeneration;
      const userAddress = await this.#walletService.getUserAddressWithDefault();
      const preparationContext: AccountSupportContext = {
        lifecycleGeneration,
        network: this.#clientService.isTestnetMode() ? 'testnet' : 'mainnet',
        userAddress,
      };
      // The result is only for the provider and account it started with.
      const assertPreparationCurrent = async (): Promise<void> => {
        this.#assertProviderLifecycleCurrent(
          lifecycleGeneration,
          'Trading wallet preparation',
        );
        // A deselected account changed too.
        const currentAddress = await this.#walletService
          .getUserAddressWithDefault()
          .catch(() => undefined);
        if (currentAddress?.toLowerCase() !== userAddress.toLowerCase()) {
          throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
        }
      };
      const { accountContext } = await this.#ensureReadyForTrading({
        requiresBuilderFee: false,
        recheckPendingReferral: true,
        accountContext: preparationContext,
      });
      await assertPreparationCurrent();
      const { network } = accountContext;
      const isRegistered = await this.#isWalletOnHyperliquid(
        userAddress,
        network,
      );
      await assertPreparationCurrent();
      // The venue rejects every write from a wallet with no HyperLiquid account
      // yet, so it is not asked to sign a builder fee approval either.
      if (!isRegistered) {
        return createNotReadyResult(
          this.#walletService.isMainAccountSignerReady()
            ? PERPS_ERROR_CODES.EXCHANGE_ACCOUNT_NOT_FOUND
            : PERPS_ERROR_CODES.KEYRING_LOCKED,
        );
      }
      await this.#ensureBuilderFeeSetup(
        undefined,
        {
          reportSignerFailure: true,
          reportRefusal: true,
        },
        accountContext,
      );
      // The builder fee setup ends quietly when the provider disconnects.
      await assertPreparationCurrent();
      if (!this.#walletService.isMainAccountSignerReady()) {
        return createNotReadyResult(PERPS_ERROR_CODES.KEYRING_LOCKED);
      }
      const ready =
        this.#tradingSetupComplete &&
        !this.#unifiedAccountSetupNeedsRetry &&
        this.#builderFeeCheckCache.has(this.#getCacheKey(network, userAddress));
      return { ready };
    } catch (error) {
      // A step failed because the signer could not sign it (or locked while
      // it ran): retryable, not logged.
      if (
        isKeyringLockedError(error) ||
        !this.#walletService.isMainAccountSignerReady()
      ) {
        return createNotReadyResult(PERPS_ERROR_CODES.KEYRING_LOCKED);
      }
      const caughtError = ensureError(
        error,
        'HyperLiquidProvider.prepareTradingWallet',
      );
      const normalizedError = normalizeHyperLiquidError(caughtError);
      if (
        normalizedError.errorCode === PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE
      ) {
        this.#deps.debugLogger.log(
          '[prepareTradingWallet] Provider replaced during preparation',
        );
      } else if (
        caughtError.message === PERPS_ERROR_CODES.NO_ACCOUNT_SELECTED
      ) {
        this.#deps.debugLogger.log(
          '[prepareTradingWallet] No account selected',
        );
      } else if (getBuilderFeeRefusal(caughtError)) {
        // Signing again cannot fix it, and orders are not blocked by it.
        this.#deps.debugLogger.log(
          '[prepareTradingWallet] Builder fee approval refused',
          { error: caughtError.message },
        );
      } else {
        this.#deps.logger.error(
          normalizedError,
          this.#getErrorContext('prepareTradingWallet'),
        );
      }
      return createNotReadyResult(normalizedError);
    }
  }

  /**
   * Check if ready to trade
   *
   * @returns A promise that resolves to the result.
   */
  async isReadyToTrade(): Promise<ReadyToTradeResult> {
    try {
      const exchangeClient = this.#clientService.getExchangeClient();
      const infoClient = this.#clientService.getInfoClient();
      const walletConnected = Boolean(exchangeClient) && Boolean(infoClient);

      let accountConnected = false;
      try {
        await this.#walletService.getCurrentAccountId();
        accountConnected = true;
      } catch (error) {
        this.#deps.debugLogger.log('Account not connected:', error);
        accountConnected = false;
      }

      const ready = walletConnected && accountConnected;

      return {
        ready,
        walletConnected,
        networkSupported: true,
      };
    } catch (error) {
      return {
        ...createNotReadyResult(error),
        walletConnected: false,
        networkSupported: false,
      };
    }
  }

  /**
   * Project the position that would remain after a proposed order.
   *
   * Fetches the asset's margin table from cached meta so liquidation uses the
   * maintenance tier at the resulting liquidation notional. A Cross position
   * is projected from the position the selected account holds and priced
   * against its Cross collateral and maintenance, as `#readCrossOrderAccount`
   * reads them; without them, or when the account holds no Cross position in
   * the market, only the margin is projected.
   *
   * @param params - Live position plus the proposed order.
   * @returns Discriminated preview; margin and liquidation are independently available.
   */
  async previewPositionModify(
    params: PositionModifyPreviewParams,
  ): Promise<PositionModifyPreviewResult> {
    const { dex: dexName } = parseAssetName(params.position.symbol);
    let marginTiers = null;

    try {
      const meta = await this.#getCachedMeta({ dexName });
      const assetInfo = meta.universe.find(
        (universeItem) => universeItem.name === params.position.symbol,
      );
      marginTiers = resolveHyperLiquidMarginTiers({
        marginTableId: assetInfo?.marginTableId,
        maxLeverage: assetInfo?.maxLeverage ?? params.position.maxLeverage,
        marginTables: meta.marginTables,
      });
    } catch (error) {
      this.#deps.debugLogger.log(
        'HyperLiquidProvider: margin table unavailable for position preview',
        {
          symbol: params.position.symbol,
          error,
        },
      );
    }

    if (params.position.leverage.type === 'cross') {
      let crossAccount: HyperLiquidCrossAccount | null = null;
      let { position } = params;
      try {
        const context = await this.#readCrossOrderAccount({
          asset: params.position.symbol,
          positionSize: Number.parseFloat(params.size),
          orderPrice: Number.parseFloat(params.price),
          leverage: params.leverage,
          isBuy: params.direction === 'long',
        });
        // The account's maintenance must already hold the modified position,
        // projected as the account reads it.
        if (context.status === 'ok' && context.hasPosition) {
          crossAccount = context.crossAccount;
          position = context.position;
        }
      } catch (error) {
        this.#deps.debugLogger.log(
          'HyperLiquidProvider: cross account unavailable for position preview',
          { symbol: params.position.symbol, error },
        );
      }
      return previewHyperLiquidCrossPositionModify({
        ...params,
        position,
        marginTiers,
        crossAccount,
      });
    }

    return previewHyperLiquidIsolatedPositionModify({
      ...params,
      marginTiers,
    });
  }

  /**
   * Calculate liquidation price using HyperLiquid's formula
   * Formula: liq_price = price - side * margin_available / position_size / (1 - maintenanceMarginRatio * side)
   * where maintenanceMarginRatio = 1 / MAINTENANCE_LEVERAGE = 1 / (2 * max_leverage)
   *
   * Cross (`marginType: 'cross'`) delegates to `estimateCrossLiquidation`.
   * Like the isolated estimate it resolves `'0'` when no positive price
   * liquidates the resulting position (`none`), and rejects
   * `LIQUIDATION_PRICE_UNAVAILABLE` when the estimate is `unavailable`.
   *
   * @param params - The operation parameters.
   * @returns A promise that resolves to the string result.
   */
  async calculateLiquidationPrice(
    params: LiquidationPriceParams,
  ): Promise<string> {
    const { entryPrice, leverage, direction, asset, positionSize } = params;
    const unavailable = PERPS_ERROR_CODES.LIQUIDATION_PRICE_UNAVAILABLE;

    // Validate inputs
    if (
      !Number.isFinite(entryPrice) ||
      !Number.isFinite(leverage) ||
      entryPrice <= 0 ||
      leverage <= 0 ||
      (direction !== 'long' && direction !== 'short')
    ) {
      throw new PerpsControllerError(unavailable, unavailable);
    }

    if (params.marginType === 'cross') {
      if (
        !asset ||
        positionSize === undefined ||
        !Number.isFinite(positionSize) ||
        positionSize <= 0
      ) {
        throw new PerpsControllerError(unavailable, unavailable);
      }
      const estimate = await this.estimateCrossLiquidation({
        symbol: asset,
        direction,
        size: String(positionSize),
        entryPrice: String(entryPrice),
        leverage,
      });
      if (estimate.status === 'unavailable') {
        throw new PerpsControllerError(unavailable, unavailable);
      }
      return estimate.status === 'price' ? estimate.price : '0';
    }

    // Get asset's max leverage to calculate maintenance margin
    let maxLeverage = PERPS_CONSTANTS.DefaultMaxLeverage; // Default fallback
    if (asset) {
      try {
        maxLeverage = await this.getMaxLeverage(asset);
      } catch (error) {
        this.#deps.debugLogger.log(
          'Failed to get max leverage for asset, using default',
          {
            asset,
            error,
          },
        );
        // Use default if we can't fetch the asset's max leverage
      }
    }

    // Calculate maintenance leverage and margin according to HyperLiquid docs
    const maintenanceLeverage = 2 * maxLeverage;
    const maintenanceMarginRatio = 1 / maintenanceLeverage;
    const side = direction === 'long' ? 1 : -1;

    // For isolated margin, we use the standard formula
    // margin_available = initial_margin - maintenance_margin_required
    const initialMargin = 1 / leverage;
    const maintenanceMargin = 1 / maintenanceLeverage;

    // Check if position can be opened
    if (initialMargin < maintenanceMargin) {
      // Position cannot be opened - leverage exceeds maximum allowed (2 * maxLeverage)
      throw new Error(
        `Invalid leverage: ${leverage}x exceeds maximum allowed leverage of ${maintenanceLeverage}x`,
      );
    }

    const marginAvailable = initialMargin - maintenanceMargin;
    const denominator = 1 - maintenanceMarginRatio * side;
    if (Math.abs(denominator) < 0.0001) {
      return String(entryPrice);
    }
    const liquidationPrice =
      entryPrice - (side * marginAvailable * entryPrice) / denominator;
    if (!Number.isFinite(liquidationPrice)) {
      throw new PerpsControllerError(unavailable, unavailable);
    }
    // A determinate isolated long can have no positive liquidation price.
    return String(Math.max(0, liquidationPrice));
  }

  /**
   * Liquidation price of the Cross position an order would leave: an opening,
   * or an add, reduce or flip of the market's position, priced against the
   * selected account's Cross collateral (`projectHyperLiquidCrossPositionModify`).
   * A `feeAmountUsd` is taken from the collateral as the fill takes it;
   * without one the estimate excludes the fee. Never rejects.
   *
   * @param params - The proposed Cross order.
   * @returns `price`, `none` when no positive price liquidates the resulting
   * position, or `unavailable` with the reason.
   */
  async estimateCrossLiquidation(
    params: EstimateCrossLiquidationParams,
  ): Promise<CrossLiquidationEstimate> {
    const { symbol, direction, leverage } = params;
    const positionSize = Number.parseFloat(params.size);
    const entryPrice = Number.parseFloat(params.entryPrice);
    if (
      !symbol ||
      (direction !== 'long' && direction !== 'short') ||
      !(positionSize > 0 && Number.isFinite(positionSize)) ||
      !(entryPrice > 0 && Number.isFinite(entryPrice)) ||
      !(leverage > 0 && Number.isFinite(leverage)) ||
      // A fee that is given must be a usable amount; it is never guessed.
      (params.feeAmountUsd !== undefined &&
        !(params.feeAmountUsd >= 0 && Number.isFinite(params.feeAmountUsd)))
    ) {
      return crossLiquidationUnavailable('missing_inputs');
    }

    try {
      const context = await this.#readCrossOrderAccount({
        asset: symbol,
        positionSize,
        orderPrice: entryPrice,
        leverage,
        isBuy: direction === 'long',
      });
      if (context.status === 'unavailable') {
        return context;
      }
      const projection = projectHyperLiquidCrossPositionModify({
        position: context.position,
        direction,
        size: params.size,
        price: params.entryPrice,
        leverage,
        // Without a fee the estimate excludes it.
        feeAmountUsd: params.feeAmountUsd ?? 0,
        marginTiers: context.marginTiers,
        crossAccount: context.crossAccount,
      });
      if (projection.status !== 'open') {
        return crossLiquidationUnavailable('missing_inputs');
      }
      const { liquidation } = projection;
      if (liquidation.status === 'price') {
        return { status: 'price', price: String(liquidation.price) };
      }
      return liquidation.status === 'covered_by_account'
        ? { status: 'none', reason: 'covered_by_account' }
        : crossLiquidationUnavailable('missing_inputs');
    } catch (error) {
      this.#deps.debugLogger.log(
        'HyperLiquidProvider: Cross account unavailable for liquidation estimate',
        { symbol, error },
      );
      return crossLiquidationUnavailable('account_unknown');
    }
  }

  /**
   * Read the selected account's Cross figures for an order on `asset`: its
   * Cross collateral and maintenance, the market's tiers and the live
   * position, flat when the account holds none.
   *
   * Standard accounts keep a separate clearinghouse per DEX. On a HIP-3 DEX
   * with `useUnifiedAccount` off, placement moves margin in from another DEX
   * when the DEX's withdrawable balance is below the order's required margin,
   * and returns the excess afterwards (`#handleHip3PreOrder`, `#handleHip3PostOrderRebalance`).
   * `hip3Funding` carries that balance and the required margin placement
   * computes, so the estimate prices the DEX as placement leaves it.
   *
   * @param params - The proposed order.
   * @param params.asset - Venue market symbol.
   * @param params.positionSize - Order size in base units.
   * @param params.orderPrice - Expected fill or limit price.
   * @param params.leverage - Leverage placement sets on the asset.
   * @param params.isBuy - Whether the order buys.
   * @returns The Cross inputs, or why they are unavailable.
   */
  async #readCrossOrderAccount({
    asset,
    positionSize,
    orderPrice,
    leverage,
    isBuy,
  }: {
    asset: string;
    positionSize: number;
    orderPrice: number;
    leverage: number;
    isBuy: boolean;
  }): Promise<
    | {
        status: 'ok';
        crossAccount: HyperLiquidCrossAccount;
        marginTiers: HyperLiquidMarginTier[] | null;
        position: PositionModifyPreviewSource;
        hasPosition: boolean;
      }
    | CrossLiquidationUnavailable
  > {
    const generation = this.#lifecycleGeneration;
    const accountId = await this.getCurrentAccountId();
    const userAddress = this.#walletService.getUserAddress(accountId);
    const { dex } = parseAssetName(asset);
    await this.#ensureClientsInitialized();
    if (
      dex !== null &&
      (!(await this.#getValidatedDexsStrict()).includes(dex) ||
        !(await this.#fetchMarketsForDex({ dex })).some(
          (market) => market.name === asset,
        ))
    ) {
      return crossLiquidationUnavailable('missing_inputs');
    }

    const meta = await this.#getCachedMeta({ dexName: dex });
    const currentAccount = await this.getCurrentAccountId();
    const market = meta.universe.find((item) => item.name === asset);
    if (
      currentAccount !== accountId ||
      generation !== this.#lifecycleGeneration
    ) {
      return crossLiquidationUnavailable('account_unknown');
    }
    if (!market || !isCrossMarginSupported(market)) {
      return crossLiquidationUnavailable('missing_inputs');
    }

    const streamed = this.#subscriptionService.getFreshCrossMarginContext(
      userAddress,
      asset,
    );
    let context: CrossMarginContext | CrossLiquidationUnavailable;
    if (streamed) {
      const position = streamed.hasPosition
        ? this.#subscriptionService
            .getCachedPositionsForDex(dex ?? '', userAddress)
            ?.find((item) => item.symbol === asset)
        : undefined;
      context =
        streamed.hasPosition && !position
          ? crossLiquidationUnavailable('account_unknown')
          : {
              status: 'ok',
              summary: streamed.summary,
              spotCollateral: streamed.spotCollateral,
              position,
            };
    } else {
      context = await this.#readCrossMarginContext(
        asset,
        accountId,
        userAddress,
        generation,
      );
    }
    if (context.status === 'unavailable') {
      return context;
    }
    const { summary, spotCollateral, position, withdrawable } = context;
    // An isolated position in the market holds no Cross maintenance.
    if (position !== undefined && position.leverage.type !== 'cross') {
      return crossLiquidationUnavailable('missing_inputs');
    }
    const accountValue = getCrossCollateral(summary, spotCollateral);
    if (
      accountValue === undefined ||
      summary === undefined ||
      summary.maintenanceMargin.trim() === ''
    ) {
      return crossLiquidationUnavailable('missing_inputs');
    }
    const maintenanceMargin = Number(summary.maintenanceMargin);
    if (!Number.isFinite(maintenanceMargin) || maintenanceMargin < 0) {
      return crossLiquidationUnavailable('missing_inputs');
    }
    const crossAccount: HyperLiquidCrossAccount = {
      accountValue,
      maintenanceMargin,
    };
    // Placement moves funds to the DEX only without Unified Account.
    if (
      dex !== null &&
      withdrawable !== undefined &&
      !this.#useUnifiedAccount
    ) {
      crossAccount.hip3Funding = {
        withdrawable,
        requiredMargin: await this.#calculateHip3RequiredMargin({
          symbol: asset,
          dexName: dex,
          positionSize,
          orderPrice,
          leverage,
          isBuy,
        }),
      };
      if (
        (await this.getCurrentAccountId()) !== accountId ||
        generation !== this.#lifecycleGeneration
      ) {
        return crossLiquidationUnavailable('account_unknown');
      }
    }
    return {
      status: 'ok',
      crossAccount,
      marginTiers: resolveHyperLiquidMarginTiers({
        marginTableId: market.marginTableId,
        maxLeverage: market.maxLeverage,
        marginTables: meta.marginTables,
      }),
      position: position ?? {
        symbol: asset,
        size: '0',
        entryPrice: '0',
        positionValue: '0',
        marginUsed: '0',
        leverage: { type: 'cross', value: leverage },
        liquidationPrice: null,
        maxLeverage: market.maxLeverage,
      },
      hasPosition: position !== undefined,
    };
  }

  /**
   * Read Cross inputs when live account coverage is incomplete.
   *
   * Unified accounts share Cross collateral across DEXs. Standard accounts
   * keep one clearinghouse per DEX, so a HIP-3 market reads its own DEX and
   * also returns its withdrawable balance for `#readCrossOrderAccount`.
   *
   * @param asset - The proposed position's market.
   * @param accountId - Selected account when the quote began.
   * @param userAddress - Venue address for the selected account.
   * @param generation - Provider lifecycle when the quote began.
   * @returns Confirmed margin inputs and any open position: `provider` for
   * an account mode without a Cross estimate, `account_unknown` when the
   * reads do not describe the selected account.
   */
  async #readCrossMarginContext(
    asset: string,
    accountId: CaipAccountId,
    userAddress: Hex,
    generation: number,
  ): Promise<CrossMarginContext | CrossLiquidationUnavailable> {
    const { dex } = parseAssetName(asset);
    const infoClient = this.#clientService.getInfoClient();
    const mode = await infoClient.userAbstraction({ user: userAddress });
    let context: CrossMarginContext;
    if (mode === HL_UNIFIED_ACCOUNT_MODE) {
      const [account, positions] = await Promise.all([
        this.#readAccountState({ accountId, throwOnUnavailable: true }, mode),
        this.getPositions({
          accountId,
          throwOnUnavailable: true,
          skipCache: true,
          includeProtection: false,
        }),
      ]);
      context = {
        status: 'ok',
        summary: account.crossMarginSummary,
        spotCollateral: account.spotCollateral,
        position: positions.find((position) => position.symbol === asset),
      };
    } else if (isHyperLiquidStandardMode(mode)) {
      const state = await infoClient.clearinghouseState(
        dex === null ? { user: userAddress } : { user: userAddress, dex },
      );
      const assetPosition = state.assetPositions.find(
        ({ position }) => position.coin === asset && Number(position.szi) !== 0,
      );
      context = {
        status: 'ok',
        summary: adaptAccountStateFromSDK(state).crossMarginSummary,
        spotCollateral: '0',
        position:
          assetPosition &&
          adaptPositionFromSDK(assetPosition, state.crossMarginSummary),
      };
      if (dex !== null) {
        const withdrawable = Number.parseFloat(state.withdrawable);
        if (!Number.isFinite(withdrawable)) {
          return crossLiquidationUnavailable('account_unknown');
        }
        context.withdrawable = withdrawable;
      }
    } else {
      return crossLiquidationUnavailable('provider');
    }

    // Account setup can migrate the same wallet while the exchange reads are
    // in flight. A snapshot from a different collateral mode cannot price it.
    const [currentMode, currentAccount] = await Promise.all([
      infoClient.userAbstraction({ user: userAddress }),
      this.getCurrentAccountId(),
    ]);
    if (
      currentMode !== mode ||
      currentAccount !== accountId ||
      generation !== this.#lifecycleGeneration
    ) {
      return crossLiquidationUnavailable('account_unknown');
    }
    return context;
  }

  /**
   * Calculate maintenance margin for a specific asset
   * According to HyperLiquid docs: maintenance_margin = 1 / (2 * max_leverage)
   *
   * @param params - The operation parameters.
   * @returns A promise that resolves to the numeric result.
   */
  async calculateMaintenanceMargin(
    params: MaintenanceMarginParams,
  ): Promise<number> {
    const { asset } = params;

    // Get asset's max leverage
    const maxLeverage = await this.getMaxLeverage(asset);

    // Maintenance margin = 1 / (2 * max_leverage)
    // This varies from 1.25% (for 40x) to 16.7% (for 3x) depending on the asset
    return 1 / (2 * maxLeverage);
  }

  /**
   * Get maximum leverage allowed for an asset
   *
   * @param asset - The asset identifier.
   * @returns A promise that resolves to the numeric result.
   */
  async getMaxLeverage(asset: string): Promise<number> {
    const lifecycleGeneration = this.#lifecycleGeneration;
    try {
      // Check cache first
      const cached = this.#maxLeverageCache.get(asset);
      const now = Date.now();

      if (
        cached &&
        now - cached.timestamp < PERFORMANCE_CONFIG.MaxLeverageCacheDurationMs
      ) {
        return cached.value;
      }

      // Read-only operation: only need client initialization, not full ensureReady()
      // (no DEX abstraction, referral, or builder fee needed for metadata)
      await this.#ensureClientsInitialized();
      this.#clientService.ensureInitialized();

      // Extract DEX name for API calls (main DEX = null)
      const { dex: dexName } = parseAssetName(asset);

      // Get asset info (uses cache to avoid redundant API calls)
      const meta = await this.#getCachedMeta({ dexName });

      // Check if meta and universe exist and is valid
      // This should never happen since getCachedMeta validates, but defensive check
      if (!meta?.universe || !Array.isArray(meta.universe)) {
        this.#deps.logger.error(
          new Error(
            '[HyperLiquidProvider] Invalid meta response in getMaxLeverage',
          ),
          this.#getErrorContext('getMaxLeverage', {
            asset,
            dexName: dexName ?? 'main',
            note: 'Meta or universe not available, using default max leverage',
          }),
        );
        return PERPS_CONSTANTS.DefaultMaxLeverage;
      }

      // asset.name format: "BTC" for main DEX, "xyz:XYZ100" for HIP-3
      const assetInfo = meta.universe.find((univ) => univ.name === asset);
      if (!assetInfo) {
        this.#deps.debugLogger.log(
          `Asset ${asset} not found in universe, using default max leverage`,
        );
        return PERPS_CONSTANTS.DefaultMaxLeverage;
      }

      if (
        this.#isCacheWriteLifecycleCurrent(
          lifecycleGeneration,
          'Maximum leverage cache write',
        )
      ) {
        this.#maxLeverageCache.set(asset, {
          value: assetInfo.maxLeverage,
          timestamp: now,
        });
      }

      return assetInfo.maxLeverage;
    } catch (error) {
      this.#deps.logger.error(
        ensureError(error, 'HyperLiquidProvider.getMaxLeverage'),
        this.#getErrorContext('getMaxLeverage', {
          asset,
        }),
      );
      return PERPS_CONSTANTS.DefaultMaxLeverage;
    }
  }

  /**
   * Calculate fees based on HyperLiquid's fee structure
   * Returns fee rate as decimal (e.g., 0.00045 for 0.045%)
   *
   * Uses the SDK's userFees API to get actual discounted rates when available,
   * falling back to base rates if the API is unavailable or user not connected.
   *
   * @param params - The operation parameters.
   * @returns A promise that resolves to the result.
   */
  async calculateFees(
    params: FeeCalculationParams,
  ): Promise<FeeCalculationResult> {
    const lifecycleGeneration = this.#lifecycleGeneration;
    const { orderType, isMaker = false, amount, symbol } = params;
    const numericAmount =
      amount === undefined ? undefined : Number.parseFloat(amount);
    const parsedAmount =
      numericAmount === undefined ||
      (Number.isFinite(numericAmount) && numericAmount >= 0)
        ? numericAmount
        : 0;

    // Every placement is charged as its execution kind: a stop_market fills as a
    // market order (taker), a stop_limit as a limit order, a scale ladder as the
    // resting limit orders it fans out into, and a TWAP as the marketable
    // suborders it crosses the book with.
    const isMarketExecution = getTriggerExecution(orderType) === 'market';

    // A chase is post-only by construction, so it can only ever fill as a maker.
    // Quoting it at the taker rate would overstate the fee whatever the caller
    // passes for `isMaker`.
    const chargesMakerRate =
      orderType === 'chase' || (!isMarketExecution && isMaker);

    // Start with base rates from config
    let feeRate = chargesMakerRate ? FEE_RATES.maker : FEE_RATES.taker;

    // Parse symbol to detect HIP-3 DEX (e.g., "xyz:TSLA" → dex="xyz", parsedSymbol="TSLA")
    const { dex, symbol: parsedSymbol } = parseAssetName(symbol);
    const isHip3Asset = dex !== null;

    // Calculate HIP-3 fee multiplier dynamically (handles Growth Mode)
    let hip3Multiplier = 1;
    if (isHip3Asset && dex && parsedSymbol) {
      hip3Multiplier = await this.#calculateHip3FeeMultiplier({
        dexName: dex,
        assetSymbol: parsedSymbol,
      });
      const originalRate = feeRate;
      feeRate *= hip3Multiplier;

      this.#deps.debugLogger.log('HIP-3 Dynamic Fee Multiplier Applied', {
        symbol,
        dex,
        parsedSymbol,
        originalBaseRate: originalRate,
        hip3BaseRate: feeRate,
        hip3Multiplier,
      });
    }

    this.#deps.debugLogger.log('HyperLiquid Fee Calculation Started', {
      orderType,
      isMaker,
      amount,
      symbol,
      isHip3Asset,
      hip3Multiplier,
      baseFeeRate: feeRate,
      baseTakerRate: FEE_RATES.taker,
      baseMakerRate: FEE_RATES.maker,
    });

    // Try to get user-specific rates if wallet is connected
    let mustRead = false;
    try {
      const userAddress = await this.#walletService.getUserAddressWithDefault();
      this.#assertProviderLifecycleCurrent(
        lifecycleGeneration,
        'User fee cache read',
      );

      this.#deps.debugLogger.log('User Address Retrieved', {
        userAddress,
        network: this.#clientService.isTestnetMode() ? 'testnet' : 'mainnet',
      });

      // Check cache first
      if (!params.skipCache && this.#isFeeCacheValid(userAddress)) {
        const cached = this.#userFeeCache.get(userAddress);
        if (cached) {
          // Same maker/taker decision as the base rates above, including the
          // post-only chase case — re-deriving it here would quote a chase at
          // the taker rate whenever the caller passed isMaker: false.
          let userFeeRate = chargesMakerRate
            ? cached.perpsMakerRate
            : cached.perpsTakerRate;

          // Apply HIP-3 dynamic multiplier to user-specific rates (includes Growth Mode)
          if (isHip3Asset && hip3Multiplier > 0) {
            userFeeRate *= hip3Multiplier;
          }

          feeRate = userFeeRate;

          this.#deps.debugLogger.log('📦 Using Cached Fee Rates', {
            cacheHit: true,
            perpsTakerRate: cached.perpsTakerRate,
            perpsMakerRate: cached.perpsMakerRate,
            spotTakerRate: cached.spotTakerRate,
            spotMakerRate: cached.spotMakerRate,
            selectedRate: feeRate,
            isHip3Asset,
            hip3Multiplier,
            cacheExpiry: new Date(cached.timestamp + cached.ttl).toISOString(),
            cacheAge: `${Math.round((Date.now() - cached.timestamp) / 1000)}s`,
          });
        }
      } else {
        mustRead = params.skipCache === true;
        this.#deps.debugLogger.log(
          'Fetching Fresh Fee Rates from HyperLiquid API',
          {
            cacheHit: false,
            userAddress,
          },
        );

        // Fetch fresh rates from SDK
        // Read-only operation: only need client initialization
        this.#assertProviderLifecycleCurrent(
          lifecycleGeneration,
          'User fee fetch',
        );
        await this.#ensureClientsInitialized();
        this.#assertProviderLifecycleCurrent(
          lifecycleGeneration,
          'User fee fetch',
        );
        this.#clientService.ensureInitialized();
        const infoClient = this.#clientService.getInfoClient();
        const userFees = await this.#readUserFees(infoClient, userAddress);

        this.#deps.debugLogger.log('HyperLiquid userFees API Response', {
          userCrossRate: userFees.userCrossRate,
          userAddRate: userFees.userAddRate,
          activeReferralDiscount: userFees.activeReferralDiscount,
          activeStakingDiscount: userFees.activeStakingDiscount,
        });

        // Parse base user rates (these don't include discounts as expected)
        const baseUserTakerRate = parseBoundedNonNegativeDecimal(
          userFees.userCrossRate,
          MAX_API_FEE_RATE,
        );
        const baseUserMakerRate = parseBoundedNonNegativeDecimal(
          userFees.userAddRate,
          MAX_API_FEE_RATE,
        );
        const baseUserSpotTakerRate = parseBoundedNonNegativeDecimal(
          userFees.userSpotCrossRate,
          MAX_API_FEE_RATE,
        );
        const baseUserSpotMakerRate = parseBoundedNonNegativeDecimal(
          userFees.userSpotAddRate,
          MAX_API_FEE_RATE,
        );

        // Apply discounts manually since HyperLiquid API doesn't apply them
        const referralDiscount = parseBoundedNonNegativeDecimal(
          userFees.activeReferralDiscount || '0',
          MAX_API_FEE_DISCOUNT,
        );
        const stakingDiscount = parseBoundedNonNegativeDecimal(
          userFees.activeStakingDiscount?.discount || '0',
          MAX_API_FEE_DISCOUNT,
        );

        if (
          baseUserTakerRate === null ||
          baseUserMakerRate === null ||
          baseUserSpotTakerRate === null ||
          baseUserSpotMakerRate === null ||
          referralDiscount === null ||
          stakingDiscount === null
        ) {
          throw new Error('Invalid fee rates received from API');
        }

        // Calculate total discount (referral + staking, but not compounding)
        const totalDiscount = Math.min(referralDiscount + stakingDiscount, 0.4); // Cap at 40%

        // Apply discount to rates
        const perpsTakerRate = baseUserTakerRate * (1 - totalDiscount);
        const perpsMakerRate = baseUserMakerRate * (1 - totalDiscount);
        const spotTakerRate = baseUserSpotTakerRate * (1 - totalDiscount);
        const spotMakerRate = baseUserSpotMakerRate * (1 - totalDiscount);

        this.#deps.debugLogger.log('Fee Discount Calculation', {
          discounts: {
            referral: `${(referralDiscount * 100).toFixed(1)}%`,
            staking: `${(stakingDiscount * 100).toFixed(1)}%`,
            total: `${(totalDiscount * 100).toFixed(1)}%`,
          },
          rates: {
            before: {
              taker: `${(baseUserTakerRate * 100).toFixed(4)}%`,
              maker: `${(baseUserMakerRate * 100).toFixed(4)}%`,
            },
            after: {
              taker: `${(perpsTakerRate * 100).toFixed(4)}%`,
              maker: `${(perpsMakerRate * 100).toFixed(4)}%`,
            },
          },
        });

        // Validate all rates are valid numbers before caching
        if (
          !Number.isFinite(perpsTakerRate) ||
          !Number.isFinite(perpsMakerRate) ||
          !Number.isFinite(spotTakerRate) ||
          !Number.isFinite(spotMakerRate) ||
          perpsTakerRate < 0 ||
          perpsMakerRate < 0 ||
          spotTakerRate < 0 ||
          spotMakerRate < 0
        ) {
          this.#deps.debugLogger.log('Fee Rate Validation Failed', {
            validation: {
              perpsTakerValid:
                Number.isFinite(perpsTakerRate) && perpsTakerRate >= 0,
              perpsMakerValid:
                Number.isFinite(perpsMakerRate) && perpsMakerRate >= 0,
              spotTakerValid:
                Number.isFinite(spotTakerRate) && spotTakerRate >= 0,
              spotMakerValid:
                Number.isFinite(spotMakerRate) && spotMakerRate >= 0,
            },
            rawValues: {
              perpsTakerRate,
              perpsMakerRate,
              spotTakerRate,
              spotMakerRate,
            },
          });
          throw new Error('Invalid fee rates received from API');
        }

        const rates = {
          perpsTakerRate,
          perpsMakerRate,
          spotTakerRate,
          spotMakerRate,
          timestamp: Date.now(),
          ttl: 5 * 60 * 1000, // 5 minutes
        };

        this.#assertProviderLifecycleCurrent(
          lifecycleGeneration,
          'User fee cache write',
        );
        this.#userFeeCache.set(userAddress, rates);
        // Same maker/taker decision as the base rates above, chase included.
        let userFeeRate = chargesMakerRate
          ? rates.perpsMakerRate
          : rates.perpsTakerRate;

        // Apply HIP-3 dynamic multiplier to API-fetched rates (includes Growth Mode)
        if (isHip3Asset && hip3Multiplier > 0) {
          userFeeRate *= hip3Multiplier;
        }

        feeRate = userFeeRate;

        this.#deps.debugLogger.log('Fee Rates Validated and Cached', {
          selectedRate: feeRate,
          selectedRatePercentage: `${(feeRate * 100).toFixed(4)}%`,
          discountApplied: perpsTakerRate < FEE_RATES.taker,
          isHip3Asset,
          hip3Multiplier,
          cacheExpiry: new Date(rates.timestamp + rates.ttl).toISOString(),
        });
      }
    } catch (error) {
      // Silently fall back to base rates
      const safeError = ensureError(
        error,
        'HyperLiquidProvider.getFeeSchedule',
      );
      // A caller that asked for the venue's own rates gets no base rates.
      if (
        mustRead ||
        safeError.message === PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE
      ) {
        throw safeError;
      }
      this.#deps.debugLogger.log(
        'Fee API Call Failed - Falling Back to Base Rates',
        {
          error: safeError.message,
          errorType: safeError.name,
          fallbackTakerRate: FEE_RATES.taker,
          fallbackMakerRate: FEE_RATES.maker,
          userAddress: 'unknown',
        },
      );
    }

    this.#assertProviderLifecycleCurrent(
      lifecycleGeneration,
      'Fee calculation',
    );

    // Protocol base fee (HyperLiquid's fee)
    const protocolFeeRate = feeRate;
    const protocolFeeAmount =
      parsedAmount === undefined ? undefined : parsedAmount * protocolFeeRate;

    // The provider policy, not the client, owns whether this placement can
    // carry a builder fee. The dedicated TWAP action has no builder field.
    const { chargesMetamaskBuilderFee } = this.#resolveOrderFeePolicy(params);
    const baseMetamaskFeeRate = chargesMetamaskBuilderFee
      ? BUILDER_FEE_CONFIG.MaxFeeDecimal
      : 0;
    const metamaskFeeDiscount =
      this.#userFeeDiscountBips === undefined
        ? 0
        : this.#userFeeDiscountBips / BASIS_POINTS_DIVISOR;
    const metamaskFeeRate = baseMetamaskFeeRate * (1 - metamaskFeeDiscount);

    if (chargesMetamaskBuilderFee && this.#userFeeDiscountBips !== undefined) {
      this.#deps.debugLogger.log('HyperLiquid: Applied MetaMask fee discount', {
        originalRate: baseMetamaskFeeRate,
        discountBips: this.#userFeeDiscountBips,
        discountPercentage: this.#userFeeDiscountBips / 100,
        adjustedRate: metamaskFeeRate,
        discountAmount: baseMetamaskFeeRate * metamaskFeeDiscount,
      });
    }

    const metamaskFeeAmount =
      parsedAmount === undefined ? undefined : parsedAmount * metamaskFeeRate;

    // Total fees
    const totalFeeRate = protocolFeeRate + metamaskFeeRate;
    const totalFeeAmount =
      parsedAmount === undefined ? undefined : parsedAmount * totalFeeRate;
    if (
      !Number.isFinite(protocolFeeRate) ||
      protocolFeeRate < 0 ||
      !Number.isFinite(metamaskFeeRate) ||
      metamaskFeeRate < 0 ||
      !Number.isFinite(totalFeeRate) ||
      totalFeeRate < 0 ||
      (protocolFeeAmount !== undefined &&
        !Number.isFinite(protocolFeeAmount)) ||
      (metamaskFeeAmount !== undefined &&
        !Number.isFinite(metamaskFeeAmount)) ||
      (totalFeeAmount !== undefined && !Number.isFinite(totalFeeAmount))
    ) {
      throw new Error('Invalid fee calculation result');
    }

    const result = {
      // Total fees
      feeRate: totalFeeRate,
      feeAmount: totalFeeAmount,

      // Protocol fees
      protocolFeeRate,
      protocolFeeAmount,

      // MetaMask fees
      metamaskFeeRate,
      metamaskFeeAmount,
      chargesMetamaskBuilderFee,
    };

    this.#deps.debugLogger.log('Final Fee Calculation Result', {
      orderType,
      amount,
      fees: {
        protocolRate: `${(protocolFeeRate * 100).toFixed(4)}%`,
        metamaskRate: `${(metamaskFeeRate * 100).toFixed(4)}%`,
        totalRate: `${(totalFeeRate * 100).toFixed(4)}%`,
        totalAmount: totalFeeAmount,
      },
      usingFallbackRates:
        protocolFeeRate === FEE_RATES.taker ||
        protocolFeeRate === FEE_RATES.maker,
    });

    return result;
  }

  /**
   * Check if the fee cache is valid for a user
   *
   * @param userAddress - The user's wallet address.
   * @private
   * @returns True if the condition is met.
   */
  #isFeeCacheValid(userAddress: string): boolean {
    const cached = this.#userFeeCache.get(userAddress);
    if (!cached) {
      return false;
    }
    return Date.now() - cached.timestamp < cached.ttl;
  }

  /**
   * Read an account's venue fees, sharing a read that is under way: one change
   * makes every open fee stream ask at once.
   *
   * @param infoClient - The client to read with.
   * @param userAddress - The account.
   * @returns The venue's answer.
   */
  async #readUserFees(
    infoClient: InfoClient,
    userAddress: Hex,
  ): Promise<UserFeesResponse> {
    const reads =
      this.#userFeeReads.get(infoClient) ??
      new Map<Hex, Promise<UserFeesResponse>>();
    this.#userFeeReads.set(infoClient, reads);
    let read = reads.get(userAddress);
    if (!read) {
      read = infoClient.userFees({ user: userAddress }).finally(() => {
        reads.delete(userAddress);
      });
      reads.set(userAddress, read);
    }
    return await read;
  }

  /**
   * Clear fee cache for a specific user or all users
   *
   * @param userAddress - Optional address to clear cache for
   */
  public clearFeeCache(userAddress?: string): void {
    if (userAddress) {
      this.#userFeeCache.delete(userAddress);
      this.#deps.debugLogger.log('Cleared fee cache for user', { userAddress });
    } else {
      this.#userFeeCache.clear();
      this.#deps.debugLogger.log('Cleared all fee cache');
    }
  }

  /**
   * Provide fixture flows an SDK client fenced to the selected account.
   *
   * @returns A promise resolving to a guarded HyperLiquid SDK ExchangeClient.
   */
  public async getExchangeClient(): Promise<ExchangeClient> {
    const accountContext = await this.#captureAccountContext();
    await this.#ensureClientsInitialized();
    await this.#assertAccountSupported(accountContext);
    const assertWritable = async (): Promise<void> =>
      await this.#assertNoKnownUnsupportedAccount(
        accountContext,
        'SDK exchange write',
        { retryMissingSupport: true },
      );
    return this.#clientService.getExchangeClient(assertWritable, {
      beforeSign: assertWritable,
      onExchangeResult: (outcome) =>
        this.#recordUnsupportedAccountFromExchangeOutcome(
          outcome,
          accountContext,
        ),
    });
  }

  /**
   * Disconnect provider
   *
   * @returns A promise that resolves to the result.
   */
  async disconnect(): Promise<DisconnectResult> {
    if (this.#disconnectOperationPromise) {
      return this.#disconnectOperationPromise;
    }

    const operation = this.#performDisconnect();
    this.#disconnectOperationPromise = operation;
    try {
      return await operation;
    } finally {
      if (this.#disconnectOperationPromise === operation) {
        this.#disconnectOperationPromise = null;
      }
    }
  }

  /**
   * Perform one provider teardown shared by every concurrent caller.
   *
   * @returns A promise that resolves to the result.
   */
  async #performDisconnect(): Promise<DisconnectResult> {
    this.#chasePlacementBlockers += 1;
    this.#strategyGeneration += 1;
    this.#disconnectOperationsInFlight += 1;
    this.#isDisconnected = true;
    this.#lifecycleGeneration += 1;
    try {
      this.#deps.debugLogger.log('HyperLiquid: Disconnecting provider', {
        isTestnet: this.#clientService.isTestnetMode(),
        timestamp: new Date().toISOString(),
      });

      // Clear subscriptions through subscription service
      this.#subscriptionService.clearAll();

      // Stop every chase loop: each holds a pending timer, and re-pricing after
      // a disconnect would sign orders against a client that is being torn down.
      // Orders already resting are deliberately left alone — disconnecting is
      // not a request to cancel the user's positions or orders.
      // Invalidate placements first, then drain every mutation before clearing
      // the registry and tearing down the clients they use.
      for (const [sessionId, session] of this.#chaseSessions.entries()) {
        if (session.active) {
          this.#stopChaseSession(sessionId);
        }
      }
      await Promise.all([...this.#chasePlacementWaiters]);
      await this.#chaseTickQueue;
      await Promise.allSettled([...this.#chaseTerminations.values()]);
      await Promise.all(
        [...this.#chaseSessions.values()].map(
          async (session) => await this.#rebalanceChaseSession(session),
        ),
      );
      // A dispatched child may still be live. Release its watch without claiming
      // a refusal: once this registry is gone there can be no reconciliation.
      for (const [handle, session] of this.#chaseSessions) {
        if (
          session.pendingInitialPlacement &&
          !session.settledReported &&
          session.unresolvedSubmission
        ) {
          session.settledReported = true;
          this.#onWaitingChaseSettled?.({
            handle,
            outcome: 'unconfirmed',
            timestamp: Date.now(),
            providerId: this.protocolId,
          });
        }
      }
      this.#chaseSessions.clear();
      this.#chaseTerminations.clear();
      this.#terminatedChaseHandles.clear();
      this.#scaleOrderGroups.clear();
      this.#cancelledScaleOrderGroups.clear();

      // Clear session caches. Capability and fee reads use the lifecycle
      // generation above to discard any old response that resolves later.
      this.clearFeeCache();
      this.#accountSupportByContext.clear();
      this.#accountSupportExpiresAt.clear();
      this.#leverageWriteLedgers.clear();
      this.#inFlightLeverageWrites.clear();
      this.#leverageFallbackChains.clear();
      this.#referralCheckCache.clear();
      this.#builderFeeCheckCache.clear();
      this.#builderFeeRefusals.clear();
      this.#subscriptionBuilderApprovalEpoch += 1;
      this.#approvedBuilderAddresses.clear();
      this.#userFeeResolution = undefined;
      this.#userFeeDiscountBips = undefined;
      // UnifiedAccountCache stays global to avoid repeated signing requests.
      this.#cachedMetaByDex.clear();
      this.#pendingValidatedDexsPromise = null;
      this.#orderCapabilitiesMarketsByDex.clear();
      this.#orderCapabilitiesRefreshByDex.clear();
      this.#cachedSpotMeta = null;
      this.#dexDiscoveryCache.reset();
      this.#dexDiscoveryComplete = false;

      // Await pending initialization before clearing to prevent the IIFE from
      // setting clientsInitialized = true after disconnect completes
      const pendingInit = this.#initializationPromise;
      const pendingReady = this.#ensureReadyPromise;
      const pendingTradingSetup = this.#tradingSetupPromise;
      const pendingBuilderFeeSetups = [
        ...this.#builderFeeSetupPromises.values(),
      ];

      // Clear references first to prevent new callers from reusing
      this.#initializationPromise = null;
      this.#ensureReadyPromise = null;
      this.#tradingSetupPromise = null;
      this.#tradingSetupComplete = false;
      this.#builderFeeSetupPromises.clear();
      this.#pendingBuilderFeeApprovals.clear();

      // Wait for pending operations to complete (ignore errors)
      // This prevents IIFEs from setting state after disconnect completes
      if (pendingInit) {
        try {
          await pendingInit;
        } catch {
          // Ignore - we're disconnecting anyway
        }
      }
      if (pendingReady) {
        try {
          await pendingReady;
        } catch {
          // Ignore - we're disconnecting anyway
        }
      }

      if (pendingTradingSetup) {
        try {
          await pendingTradingSetup;
        } catch {
          // Ignore - we're disconnecting anyway
        }
      }

      for (const pendingBuilderFeeSetup of pendingBuilderFeeSetups) {
        try {
          await pendingBuilderFeeSetup;
        } catch {
          // Ignore - we're disconnecting anyway
        }
      }

      // Reset client initialization flag so wallet adapter will be recreated with new account
      // This fixes account synchronization issue where old account's address persists in wallet adapter
      this.#clientsInitialized = false;

      // Only after the pending setups above settled: a lookup that failed on
      // the transport while they were awaited must not carry its cooldown
      // into the next session.
      this.#unifiedAccountTransportRetryAt = 0;

      // Disconnect client service
      await this.#clientService.disconnect();

      this.#deps.debugLogger.log('HyperLiquid: Provider fully disconnected', {
        timestamp: new Date().toISOString(),
      });

      return { success: true };
    } catch (error) {
      return createErrorResult(error, { success: false });
    } finally {
      this.#chasePlacementBlockers -= 1;
      this.#disconnectOperationsInFlight -= 1;
    }
  }

  /**
   * Lightweight WebSocket health check using SDK's built-in ready() method
   * Checks if WebSocket connection is open without making expensive API calls
   *
   * @param timeoutMs - Optional timeout in milliseconds (defaults to WEBSOCKET_PING_TIMEOUT_MS)
   * @throws {Error} If WebSocket connection times out or fails
   */
  async ping(timeoutMs?: number): Promise<void> {
    // Read-only operation: only need client initialization
    await this.#ensureClientsInitialized();
    this.#clientService.ensureInitialized();

    const subscriptionClient = this.#clientService.getSubscriptionClient();
    if (!subscriptionClient) {
      throw new Error('Subscription client not initialized');
    }

    const timeout = timeoutMs ?? PERPS_CONSTANTS.WebsocketPingTimeoutMs;

    this.#deps.debugLogger.log(
      `HyperLiquid: WebSocket health check ping starting (timeout: ${timeout}ms)`,
    );

    const controller = new AbortController();
    let didTimeout = false;

    const timeoutId = setTimeout(() => {
      didTimeout = true;
      controller.abort();
    }, timeout);

    try {
      // Use SDK's built-in ready() method which checks socket.readyState === OPEN
      // This is much more efficient than creating a subscription just for health check
      await subscriptionClient.config_.transport.ready(controller.signal);

      this.#deps.debugLogger.log(
        'HyperLiquid: WebSocket health check ping succeeded',
      );
    } catch (error) {
      // Check if we timed out first
      if (didTimeout) {
        this.#deps.debugLogger.log(
          `HyperLiquid: WebSocket health check ping timed out after ${timeout}ms`,
        );
        throw new Error(PERPS_ERROR_CODES.CONNECTION_TIMEOUT);
      }

      // Otherwise throw the actual error
      this.#deps.debugLogger.log(
        'HyperLiquid: WebSocket health check ping failed',
        error,
      );
      throw ensureError(error, 'HyperLiquidProvider.ping');
    } finally {
      clearTimeout(timeoutId);
    }
  }

  /**
   * Get the current WebSocket connection state from the client service.
   * Used by the UI to monitor connection health and show notifications.
   *
   * @returns The current WebSocket connection state
   */
  getWebSocketConnectionState(): WebSocketConnectionState {
    return this.#clientService.getConnectionState();
  }

  /**
   * Subscribe to WebSocket connection state changes.
   * The listener will be called immediately with the current state and whenever the state changes.
   *
   * @param listener - Callback function that receives the new connection state and reconnection attempt
   * @returns Unsubscribe function to remove the listener
   */
  subscribeToConnectionState(
    listener: (
      state: WebSocketConnectionState,
      reconnectionAttempt: number,
    ) => void,
  ): () => void {
    return this.#clientService.subscribeToConnectionState(listener);
  }

  /**
   * Manually trigger a WebSocket reconnection attempt.
   * Used by the UI retry button when connection is lost.
   *
   * @returns A promise that resolves when the operation completes.
   */
  async reconnect(): Promise<void> {
    await this.#clientService.reconnect();
    // The socket was rebuilt: the unified-account setup can run again now.
    this.#unifiedAccountTransportRetryAt = 0;
  }

  /**
   * Get list of available HIP-3 builder-deployed DEXs
   *
   * @param _params - Optional parameters (reserved for future filters/pagination)
   * @returns Array of DEX names (empty string '' represents main DEX)
   */
  async getAvailableDexs(_params?: GetAvailableDexsParams): Promise<string[]> {
    try {
      // Read-only operation: only need client initialization
      await this.#ensureClientsInitialized();
      this.#clientService.ensureInitialized();

      const infoClient = this.#clientService.getInfoClient();
      const dexs = await infoClient.perpDexs();

      // Map DEX objects to names: null -> '' (main DEX), object -> object.name
      return dexs.map((dex) => (dex === null ? '' : dex.name));
    } catch (error) {
      this.#deps.logger.error(
        ensureError(error, 'HyperLiquidProvider.getAvailableDexs'),
        {
          context: {
            name: 'HyperLiquidProvider.getAvailableDexs',
            data: { action: 'fetch_available_dexs' },
          },
        },
      );
      throw error;
    }
  }

  async fetchHistoricalCandles(options: {
    symbol: string;
    interval: CandlePeriod;
    limit?: number;
    endTime?: number;
  }): Promise<CandleData> {
    this.#clientService.ensureInitialized();
    const result = await this.#clientService.fetchHistoricalCandles(options);
    return (
      result ?? {
        symbol: options.symbol,
        interval: options.interval,
        candles: [],
      }
    );
  }

  /**
   * Get block explorer URL for an address or just the base URL
   *
   * @param address - Optional address to append to the base URL
   * @returns Block explorer URL
   */
  getBlockExplorerUrl(address?: string): string {
    const network = this.#clientService.isTestnetMode() ? 'testnet' : 'mainnet';
    const baseUrl =
      network === 'testnet'
        ? 'https://app.hyperliquid-testnet.xyz'
        : 'https://app.hyperliquid.xyz';

    if (address) {
      return `${baseUrl}/explorer/address/${address}`;
    }

    return `${baseUrl}/explorer`;
  }

  #getBuilderAddress(isTestnet: boolean): string {
    // || intentional: env vars default to '' which must fall through to the hardcoded default
    if (isTestnet) {
      // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
      return this.#builderAddressTestnet || BUILDER_FEE_CONFIG.TestnetBuilder;
    }
    // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
    return this.#builderAddressMainnet || BUILDER_FEE_CONFIG.MainnetBuilder;
  }

  /**
   * The dedicated subscription builder address for this network, if configured.
   *
   * @deprecated Only {@link approveSubscriptionBuilderFee} still reads this;
   * order construction no longer does. See that method for the removal plan.
   * @param isTestnet - Whether the provider is in testnet mode.
   * @returns The configured address, or undefined.
   */
  #getSubscriptionBuilderAddress(isTestnet: boolean): string | undefined {
    return isTestnet
      ? this.#subscriptionBuilderAddressTestnet
      : this.#subscriptionBuilderAddressMainnet;
  }

  #getReferralCode(isTestnet: boolean): string {
    return isTestnet
      ? REFERRAL_CONFIG.TestnetCode
      : REFERRAL_CONFIG.MainnetCode;
  }

  /**
   * Ensure user has a MetaMask referral code set
   * Called once during initialization (ensureReady) to set up referral for the session
   * Uses GLOBAL cache to persist across provider reconnections
   * This prevents repeated signing requests for hardware wallets.
   *
   * Note: This is network-specific - testnet and mainnet have separate referral states
   * Note: Non-blocking - failures are logged to Sentry but don't prevent trading
   *
   * @param accountContext - Account/network/lifecycle captured by the action
   * that is allowed to authorize a referral write.
   */
  async #ensureReferralSet(
    accountContext?: AccountSupportContext,
  ): Promise<void> {
    this.#referralSetupNeedsRetry = false;
    this.#referralAwaitsBuilderCode = false;
    const network =
      accountContext?.network ??
      (this.#clientService.isTestnetMode() ? 'testnet' : 'mainnet');
    const isTestnet = network === 'testnet';
    const expectedReferralCode = this.#getReferralCode(isTestnet);
    const referrerAddress = this.#getBuilderAddress(isTestnet);

    let userAddress = accountContext?.userAddress;
    if (!userAddress) {
      try {
        userAddress = await this.#walletService.getUserAddressWithDefault();
      } catch {
        return; // Can't proceed without address
      }
    }

    if (userAddress.toLowerCase() === referrerAddress.toLowerCase()) {
      this.#deps.debugLogger.log(
        '[ensureReferralSet] User is builder, skipping',
        { network },
      );
      return;
    }

    // Skip the referral write for unfunded wallets — same proactive gate
    // as `#ensureUnifiedAccountEnabled`. `exchangeClient.setReferrer`
    // rejects with "User or API Wallet 0x... does not exist." for wallets
    // that have not yet deposited.
    const isRegistered = await this.#isWalletOnHyperliquid(
      userAddress,
      network,
    );
    if (!isRegistered) {
      this.#deps.debugLogger.log(
        '[ensureReferralSet] Wallet not yet on Hyperliquid, deferring referral setup',
        { network },
      );
      return;
    }

    // Check GLOBAL cache first
    const globalCached = PerpsSigningCache.getReferral(network, userAddress);
    if (globalCached?.attempted) {
      this.#deps.debugLogger.log(
        '[ensureReferralSet] Using global cache (prevents hardware wallet prompt spam)',
        { network, success: globalCached.success },
      );
      return;
    }

    // Wait while another provider attempts it. That attempt may end without
    // caching a result (its signer could not sign), so take the lock once it
    // is free and re-check the cache under it. The lock is checked and taken
    // with no await in between, so only one of several waiters gets it.
    let inFlightPromise = PerpsSigningCache.isInFlight(
      'referral',
      network,
      userAddress,
    );
    while (inFlightPromise) {
      this.#deps.debugLogger.log(
        '[ensureReferralSet] Global in-flight, waiting...',
        { network },
      );
      await inFlightPromise;
      inFlightPromise = PerpsSigningCache.isInFlight(
        'referral',
        network,
        userAddress,
      );
    }

    // Set global in-flight lock
    const completeInFlight = PerpsSigningCache.setInFlight(
      'referral',
      network,
      userAddress,
    );

    try {
      // Re-check cache after acquiring lock
      const recheckCache = PerpsSigningCache.getReferral(network, userAddress);
      if (recheckCache?.attempted) {
        this.#deps.debugLogger.log(
          '[ensureReferralSet] Completed by another provider',
          { network },
        );
        completeInFlight();
        return;
      }

      const codeStatus = await this.#getReferralCodeStatus();
      if (accountContext) {
        await this.#assertNoKnownUnsupportedAccount(
          accountContext,
          'Referral code lookup',
        );
      }
      if (codeStatus !== 'ready') {
        this.#deps.debugLogger.log(
          '[ensureReferralSet] Builder referral not ready, skipping',
          { network, codeStatus },
        );
        // Don't cache. A failed lookup (already logged) waits for the next
        // setup; a code that is not ready yet, for the next preparation.
        this.#referralAwaitsBuilderCode = codeStatus === 'pending';
        completeInFlight();
        return;
      }

      // Check if user already has a referral on-chain
      const hasReferral = await this.#checkReferralSet(userAddress);
      if (accountContext) {
        await this.#assertNoKnownUnsupportedAccount(
          accountContext,
          'Referral account lookup',
        );
      }

      if (hasReferral) {
        // Already has referral on-chain
        PerpsSigningCache.setReferral(network, userAddress, {
          attempted: true,
          success: true,
        });
        this.#deps.debugLogger.log(
          '[ensureReferralSet] Already has referral on-chain',
          { network },
        );
      } else {
        this.#deps.debugLogger.log(
          '[ensureReferralSet] Setting referral (will show signing request)',
          { network, referralCode: expectedReferralCode },
        );
        const result = await this.#setReferralCode(accountContext);
        if (result) {
          this.#deps.debugLogger.log(
            '[ensureReferralSet] Referral set successfully',
            { network },
          );
          PerpsSigningCache.setReferral(network, userAddress, {
            attempted: true,
            success: true,
          });
        } else {
          PerpsSigningCache.setReferral(network, userAddress, {
            attempted: true,
            success: false,
          });
          this.#deps.debugLogger.log(
            '[ensureReferralSet] Failed, cached to prevent retries',
            { network },
          );
        }
      }
      completeInFlight();
    } catch (error) {
      // The signer could not sign (a locked keyring, or an unavailable or
      // rejected agent; HyperLiquid keeps the cause in `cause`): leave the
      // cache empty and attempt the referral again at the next setup.
      if (await this.#classifySignerFailure(error)) {
        this.#deps.debugLogger.log(
          '[ensureReferralSet] Signer unavailable, will retry later',
        );
        this.#referralSetupNeedsRetry = true;
        completeInFlight();
        return;
      }

      if (
        accountContext &&
        this.#recordUnsupportedAccountFromError(error, accountContext)
      ) {
        completeInFlight();
        return;
      }

      // Safety net: wallet looked registered but the SDK still rejects with
      // "User or API Wallet 0x... does not exist." Do not forward to Sentry.
      // The walletRegistered cache stores positive observations only, so no
      // demotion is needed; the next entry will re-probe.
      if (isHyperLiquidUserNotFoundError(error)) {
        this.#deps.debugLogger.log(
          '[ensureReferralSet] Wallet not on Hyperliquid (race/stale-cache), deferring referral',
          { network, user: userAddress },
        );
        completeInFlight();
        return;
      }

      if (
        accountContext &&
        getHyperLiquidWriteGuardCode(error) ===
          PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE
      ) {
        completeInFlight();
        throw error;
      }

      // Cache failure to prevent retries
      PerpsSigningCache.setReferral(network, userAddress, {
        attempted: true,
        success: false,
      });
      this.#deps.debugLogger.log(
        '[ensureReferralSet] Error, cached to prevent retries',
        {
          network,
          error: ensureError(error, 'HyperLiquidProvider.ensureReferralSet')
            .message,
        },
      );
      completeInFlight();

      // Non-blocking: Log to Sentry but don't throw
      this.#deps.logger.error(
        ensureError(error, 'HyperLiquidProvider.ensureReferralSet'),
        this.#getErrorContext('ensureReferralSet', {
          note: 'Referral setup failed (non-blocking), cached to prevent retries',
        }),
      );
    }
  }

  /**
   * Check whether the builder's referral code can be used.
   *
   * @returns `ready`, `pending` while the builder's code is not ready yet, or
   * `failed` when the lookup failed or the code on file does not match (logged).
   */
  async #getReferralCodeStatus(): Promise<'ready' | 'pending' | 'failed'> {
    try {
      const infoClient = this.#clientService.getInfoClient();
      const isTestnet = this.#clientService.isTestnetMode();
      const code = this.#getReferralCode(isTestnet);
      const referrerAddr = this.#getBuilderAddress(isTestnet);

      const referral = await infoClient.referral({ user: referrerAddr });

      const stage = referral.referrerState?.stage;

      if (stage === 'ready') {
        const onFile = referral.referrerState?.data?.code || '';
        if (onFile.toUpperCase() !== code.toUpperCase()) {
          throw new Error(
            `Ready for referrals but there is a config code mismatch ${onFile} vs ${code}`,
          );
        }
        return 'ready';
      }

      // Not ready yet - log as debugLogger since this is expected during setup phase
      this.#deps.debugLogger.log(
        '[getReferralCodeStatus] Referral code not ready',
        {
          stage,
          code,
          referrerAddr,
        },
      );
      return 'pending';
    } catch (error) {
      this.#deps.logger.error(
        ensureError(error, 'HyperLiquidProvider.getReferralCodeStatus'),
        this.#getErrorContext('getReferralCodeStatus', {
          code: this.#getReferralCode(this.#clientService.isTestnetMode()),
          referrerAddress: this.#getBuilderAddress(
            this.#clientService.isTestnetMode(),
          ),
        }),
      );
      return 'failed';
    }
  }

  /**
   * Check if user has a referral code set with HyperLiquid
   *
   * @param userAddress - Account to inspect, or the currently selected account
   * when omitted.
   * @returns Promise resolving to true if referral is set, false otherwise
   */
  async #checkReferralSet(userAddress?: string): Promise<boolean> {
    try {
      const infoClient = this.#clientService.getInfoClient();
      const referralUserAddress =
        userAddress ?? (await this.#walletService.getUserAddressWithDefault());

      // Call HyperLiquid API to check if user has a referral set
      const referralData = await infoClient.referral({
        user: referralUserAddress,
      });

      this.#deps.debugLogger.log('Referral check result:', {
        userAddress: referralUserAddress,
        referralData,
      });

      return Boolean(referralData?.referredBy?.code);
    } catch (error) {
      // Benign for unfunded wallets — downgrade to debug log, do not Sentry.
      if (isHyperLiquidUserNotFoundError(error)) {
        this.#deps.debugLogger.log(
          '[checkReferralSet] Wallet not on Hyperliquid yet, treating as no referral',
          {
            error: ensureError(error, 'HyperLiquidProvider.checkReferralSet')
              .message,
          },
        );
        return false;
      }
      this.#deps.logger.error(
        ensureError(error, 'HyperLiquidProvider.checkReferralSet'),
        this.#getErrorContext('checkReferralSet', {
          note: 'Error checking referral status, will retry',
        }),
      );
      // do not throw here, return false as we can try to set it again
      return false;
    }
  }

  /**
   * Set MetaMask as the user's referrer on HyperLiquid
   *
   * @param accountContext - Account/network/lifecycle captured by the action
   * that is allowed to authorize this write.
   * @returns A promise that resolves to the boolean result.
   */
  async #setReferralCode(
    accountContext?: AccountSupportContext,
  ): Promise<boolean> {
    try {
      // Without a captured action context, check the current account before
      // signing so the write is still fenced.
      const writeContext =
        accountContext ?? (await this.#assertAccountSupported());
      await this.#assertNoKnownUnsupportedAccount(
        writeContext,
        'Referral setup',
      );
      const exchangeClient = this.#getAccountGuardedExchangeClient(
        writeContext,
        'Referral setup dispatch',
      );
      const referralCode = this.#getReferralCode(
        this.#clientService.isTestnetMode(),
      );

      this.#deps.debugLogger.log('[setReferralCode] Setting referral code', {
        code: referralCode,
        network: this.#clientService.isTestnetMode() ? 'testnet' : 'mainnet',
      });

      // set the referral code
      const result = await exchangeClient.setReferrer({
        code: referralCode,
      });

      this.#deps.debugLogger.log(
        '[setReferralCode] Referral code set result',
        result,
      );

      if (
        result?.status !== 'ok' &&
        accountContext &&
        this.#recordUnsupportedAccountFromError(
          new Error(`Referral setup failed: ${JSON.stringify(result)}`),
          accountContext,
        )
      ) {
        return false;
      }

      return result?.status === 'ok';
    } catch (error) {
      if (
        accountContext &&
        (getHyperLiquidWriteGuardCode(error) ===
          PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE ||
          this.#recordUnsupportedAccountFromError(error, accountContext))
      ) {
        throw error;
      }
      // Retryable (a locked keyring, an unavailable agent, or one the venue
      // rejected): `#ensureReferralSet` retries at the next entry, so it is
      // not an error to report.
      if (await this.#isSignerFailure(error)) {
        throw error;
      }
      // Benign for unfunded wallets — downgrade and rethrow so the outer
      // `#ensureReferralSet` catch self-heals the walletRegistered gate
      // without forwarding to Sentry.
      if (isHyperLiquidUserNotFoundError(error)) {
        this.#deps.debugLogger.log(
          '[setReferralCode] Wallet not on Hyperliquid yet, skipping referral write',
          {
            error: ensureError(error, 'HyperLiquidProvider.setReferralCode')
              .message,
          },
        );
        throw error;
      }
      this.#deps.logger.error(
        ensureError(error, 'HyperLiquidProvider.setReferralCode'),
        this.#getErrorContext('setReferralCode', {
          code: this.#getReferralCode(this.#clientService.isTestnetMode()),
        }),
      );
      // Rethrow to be caught by retry logic in ensureReferralSet
      throw error;
    }
  }
}
