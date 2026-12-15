import type {
  NotificationPreferences,
  PerpsWatchlistMarkets,
} from '@metamask/authenticated-user-storage';
import {
  BaseController,
  ControllerGetStateAction,
  ControllerStateChangedEvent,
  ControllerStateChangeEvent,
  StateMetadata,
} from '@metamask/base-controller';
import type { StateChangeListener } from '@metamask/base-controller';
import { ORIGIN_METAMASK } from '@metamask/controller-utils';
import type { Messenger } from '@metamask/messenger';
import { hasProperty } from '@metamask/utils';
import type { CaipAccountId, Hex, Json } from '@metamask/utils';
import { v4 as uuidv4 } from 'uuid';

import {
  CandlePeriod,
  VISIBLE_CANDLE_COUNT_CONFIG,
} from './constants/chartConfig.js';
import {
  PERPS_EVENT_PROPERTY,
  PERPS_EVENT_VALUE,
} from './constants/eventNames.js';
import {
  canonicalizeHyperLiquidDexes,
  isCrossMarginSupported,
  MAINNET_HIP3_CONFIG,
  TESTNET_HIP3_CONFIG,
  USDC_SYMBOL,
} from './constants/hyperLiquidConfig.js';
import { PerpsMeasurementName } from './constants/performanceMetrics.js';
import type {
  SortOptionId,
  OrderBookPreferences,
  ProLayoutPreferences,
  PerpsMode,
} from './constants/perpsConfig.js';
import {
  PERPS_ACCESS_CONFIG,
  PERPS_CONSTANTS,
  MARKET_SORTING_CONFIG,
  buildProviderCacheKey,
  MAX_SLIPPAGE_BOUNDS,
  DEFAULT_PERPS_MODE,
  DEFAULT_ORDER_BOOK_PREFERENCES,
  DEFAULT_PRO_LAYOUT_PREFERENCES,
  DEFAULT_SELECTED_ORDER_TYPE,
  FEE_CHANGE_SETTLE_MS,
  MARKET_CHANGE_SETTLE_MS,
  MAX_TIMEOUT_MS,
} from './constants/perpsConfig.js';
import { isOrdersStreamPaused, PerpsControllerError } from './errors.js';
import {
  createAvailableToTradeUnavailableError,
  isAvailableToTradeUnavailableError,
} from './internal/availableToTrade.js';
import type { PerpsControllerMethodActions } from './PerpsController-method-action-types.js';
import type { PerpsErrorCode } from './perpsErrorCodes.js';
import { isPerpsErrorCode, PERPS_ERROR_CODES } from './perpsErrorCodes.js';
import { AggregatedPerpsProvider } from './providers/AggregatedPerpsProvider.js';
import type { AggregatedAccountSubscriptionParams } from './providers/AggregatedPerpsProvider.js';
import { HyperLiquidProvider } from './providers/HyperLiquidProvider.js';
import { isPerpsProviderType } from './routing/isPerpsProviderType.js';
import { resolveTradeConfigProviderKey } from './routing/resolveTradeConfigProviderKey.js';
import { AccountService } from './services/AccountService.js';
import { isMainAccountSignerReady } from './services/accountSigner.js';
import { AgentBindings } from './services/agentSigner.js';
import { DataLakeService } from './services/DataLakeService.js';
import { DepositService } from './services/DepositService.js';
import { EligibilityService } from './services/EligibilityService.js';
import { FeatureFlagConfigurationService } from './services/FeatureFlagConfigurationService.js';
import { LighterNotificationEnrollmentService } from './services/LighterNotificationEnrollmentService.js';
import { MarketDataService } from './services/MarketDataService.js';
import { isMissingActionHandlerError } from './services/missingActionHandler.js';
import { PerpsAccessService } from './services/PerpsAccessService.js';
import type { PerpsAccessNetwork } from './services/PerpsAccessService.js';
import { isProviderOnTestnet } from './services/providerNetwork.js';
import { RewardsIntegrationService } from './services/RewardsIntegrationService.js';
import type { ServiceContext } from './services/ServiceContext.js';
import { StreamChannelManager } from './services/StreamChannelManager.js';
import type {
  StreamChannelKey,
  StreamChannelSource,
} from './services/StreamChannelManager.js';
import { TerminalMarketService } from './services/TerminalMarketService.js';
import { TradingService } from './services/TradingService.js';
// PerpsStreamChannelKey removed: using string for channel keys (PerpsStreamManager.pauseChannel takes string)
import {
  WebSocketConnectionState,
  PerpsAnalyticsEvent,
  PerpsTraceNames,
  PerpsTraceOperations,
  isVersionGatedFeatureFlag,
  MARKET_CATEGORIES,
  // Platform dependencies interface for core migration (bundles all platform-specific deps)
} from './types/index.js';
import type {
  AccountState,
  AssetRoute,
  CancelOrderParams,
  CancelOrderResult,
  CancelOrdersParams,
  CancelOrdersResult,
  ChaseOrder,
  GetChaseOrderOwnershipParams,
  ReconcileChaseOrderCancellationParams,
  ReconcileChaseOrderCancellationResult,
  PerpsChaseOrderOwnership,
  ChaseOrderMaxDistanceReached,
  WaitingChaseSettled,
  ClosePositionParams,
  ClosePositionsParams,
  ClosePositionsResult,
  WithBatchOperationStatus,
  DepositWithConfirmationParams,
  EditOrderParams,
  FeeCalculationParams,
  FeeCalculationResult,
  FlipPositionParams,
  Funding,
  ControllerGetAccountStateParams,
  GetAccountSupportParams,
  GetExchangeAccountStatusParams,
  ExchangeAccountStatus,
  ExchangeAccountStatusState,
  RefreshVenueAccountParams,
  RefreshVenueAccountResult,
  DepositDescriptorParams,
  GetMaxDepositAmountParams,
  GetMaxDepositAmountResult,
  IsDepositAccountCreationParams,
  IsDepositAccountCreationResult,
  PerpsDepositAmountUpdateResult,
  PerpsDepositDescriptor,
  PerpsWithdrawRequiredAssetDescriptor,
  UpdateDepositAmountParams,
  WithdrawRequiredAssetParams,
  GetAvailableDexsParams,
  GetFundingParams,
  GetMarketDataWithPricesParams,
  GetMarketsParams,
  GetOrderCapabilitiesParams,
  GetMarginAdjustmentLimitsParams,
  GetMarginModeLockParams,
  GetMarketMetaParams,
  GetScalePriceLadderParams,
  GetOrderFillsParams,
  GetPublicTradesParams,
  GetOrdersParams,
  GetPositionsParams,
  PerpsProvider,
  LiquidationPriceParams,
  LiveDataConfig,
  MaintenanceMarginParams,
  PositionModifyPreviewParams,
  PositionModifyPreviewResult,
  CrossLiquidationEstimate,
  EstimateCrossLiquidationParams,
  MarginMode,
  MarginResult,
  MarketInfo,
  Order,
  OrderCapabilitiesUnavailableReason,
  MarginModeLockUnavailableReason,
  OrderDirection,
  OrderFill,
  OrderParams,
  OrderResult,
  PerpsControllerConfig,
  PerpsMarketData,
  PerpsOrderCapabilities,
  MarginAdjustmentLimits,
  PerpsMarginModeLock,
  PerpsMarketMeta,
  PerpsScalePriceLadder,
  ScalePriceLadderUnavailableReason,
  PerpsPendingManualRecovery,
  PerpsRecoveredDispatch,
  AttachedOrderGroup,
  PerpsRecoveryVenueReview,
  ScaleOrderGroup,
  ResolveRecoveryProtectionParams,
  ResolveWithdrawalRouteParams,
  PerpsRecoveryProtectionResult,
  Position,
  PublicTrade,
  PerpsStreamName,
  PerpsStreamSnapshot,
  PerpsStreamSnapshotParams,
  SubscribeAccountParams,
  SubscribeCandlesParams,
  SubscribeOICapsParams,
  SubscribeAvailableToTradeParams,
  SubscribeConnectionLatencyParams,
  SubscribeFeeRatesParams,
  SubscribeTradingAgentValidityParams,
  PerpsFeeRates,
  SubscribeMarginAdjustmentLimitsParams,
  SubscribeMarketMetaParams,
  SubscribeOrderBookParams,
  SubscribeOrderFillsParams,
  SubscribeOrdersParams,
  SubscribeTwapOrdersParams,
  SubscribeLiveTwapOrdersParams,
  SubscribeChaseOrderListsParams,
  SubscribePositionsParams,
  PriceUpdate,
  SubscribePricesParams,
  SubscribePublicTradesParams,
  SubscribeProviderHealthParams,
  PerpsProviderHealth,
  ReadyToTradeResult,
  SwitchProviderResult,
  SetDefaultProviderResult,
  ToggleTestnetResult,
  TwapOrder,
  UpdateMarginParams,
  UpdatePositionTPSLParams,
  ReplacePositionTPSLLegParams,
  WithdrawParams,
  WithdrawResult,
  WithdrawalRoute,
  GetHistoricalPortfolioParams,
  HistoricalPortfolioResult,
  OrderType,
  PerpsAgentAccount,
  PerpsAgentSigner,
  PerpsPlatformDependencies,
  PerpsActiveProviderMode,
  PerpsAccess,
  PerpsAccountSupport,
  PerpsEnrollment,
  PerpsAnalyticsProperties,
  PerpsAttributionContext,
  PerpsProviderAccountStateEntry,
  PerpsProviderType,
  PerpsProviderTradeConfigurations,
  PerpsTradeConfiguration,
  PerpsUserDataSnapshot,
  PerpsSelectedPaymentToken,
  PerpsRemoteFeatureFlagState,
  PerpsTransactionParams,
  PerpsAddTransactionOptions,
  MarketTypeFilter,
  PerpsVenueAccess,
} from './types/index.js';
import type { SortDirection } from './types/index.js';
import type {
  LighterAuthConfig,
  LighterSignerBridge,
  LighterTransferParams,
  LighterTransferResult,
} from './types/lighter-types.js';
import type {
  PerpsControllerAllowedActions,
  PerpsControllerAllowedEvents,
} from './types/messenger.js';
import type { CandleData } from './types/perps-types.js';
import {
  LastTransactionResult,
  TransactionStatus,
} from './types/transactionTypes.js';
import { buildAggregatedAccountState } from './utils/accountAggregation.js';
import {
  getCaipAccountAddress,
  getSelectedEvmAccountFromMessenger,
} from './utils/accountUtils.js';
import {
  createLiveChaseOrderList,
  createLiveTwapOrderList,
} from './utils/advancedOrderLists.js';
import type { CanceledChaseOrder } from './utils/advancedOrderLists.js';
import { withBatchOperationStatus } from './utils/batchOperationStatus.js';
import { batchRouteRefusal, resolveBatchRoute } from './utils/batchRoute.js';
import { resolveCancelSelection } from './utils/cancelOrders.js';
import { resolveCloseSelection } from './utils/closePositions.js';
import {
  PERPS_ERROR_ACTION,
  PERPS_ERROR_COMPONENT,
  PERPS_ERROR_OPERATION,
  createPerpsErrorContext,
} from './utils/errorContext.js';
import type {
  PerpsErrorTags,
  PerpsLoggerOptions,
} from './utils/errorContext.js';
import {
  ensureError,
  isAbortError,
  isDeviceNetworkError,
} from './utils/errorUtils.js';
import { parseAssetName } from './utils/hyperLiquidAdapter.js';
import { captureScaleOrderParams } from './utils/lighterScaleOrders.js';
import {
  clonePerpsMarketData,
  compileMarketPattern,
  getPerpsWatchlistReferences,
  isSharedPerpsMarketReference,
  shouldIncludeMarket,
} from './utils/marketUtils.js';
import type { CompiledMarketPattern } from './utils/marketUtils.js';
import { isStrategyOrderType } from './utils/orderTypes.js';
import {
  findVenueAccess,
  getFallbackVenues,
  getListedMarketSources,
  getProviderVenues,
  getVenueKey,
  isProviderFullyOpen,
  isSamePerpsAccess,
  resolvePerpsAccess,
} from './utils/perpsAccess.js';
import {
  hydrateFromDiskSync,
  persistMarketEntriesToDisk,
  persistUserEntriesToDisk,
} from './utils/perpsDiskPersistence.js';
import type { DiskCacheUserEntry } from './utils/perpsDiskPersistence.js';
import {
  getProviderHealthOf,
  subscribeToProviderHealthOf,
} from './utils/providerHealth.js';
import { wait } from './utils/wait.js';

type LighterTransferProvider = PerpsProvider & {
  submitTransfer: (
    params: LighterTransferParams,
  ) => Promise<LighterTransferResult>;
};

/**
 * Whether a provider is the Lighter provider and can send L2 transfers. The
 * protocol ID is checked too, so another venue with a `submitTransfer` method
 * never receives a Lighter transfer.
 *
 * @param provider - A registered provider.
 * @returns True when the provider is Lighter and has `submitTransfer`.
 */
const isLighterTransferProvider = (
  provider: PerpsProvider,
): provider is LighterTransferProvider =>
  provider.protocolId === 'lighter' &&
  typeof (provider as Partial<LighterTransferProvider>).submitTransfer ===
    'function';

/**
 * Keys that must never index into a persisted state record. Assigning under
 * `__proto__` on a plain object redirects its prototype instead of adding an
 * own entry, and `constructor`/`prototype` shadow built-ins. Mirrors the
 * `isOwnStringKey` guard in `advanced-chart-core`.
 *
 * @param key - A caller-supplied record key.
 * @returns True when the key must not be used.
 */
const isUnsafeRecordKey = (key: string): boolean =>
  key === '__proto__' || key === 'constructor' || key === 'prototype';

const CONNECTION_ERROR_TAGS: PerpsErrorTags = {
  operation: PERPS_ERROR_OPERATION.ConnectionManagement,
  component: PERPS_ERROR_COMPONENT.ConnectionManager,
  action: PERPS_ERROR_ACTION.ConnectionConnection,
};

// A browser that could not fetch a dynamically imported module rejects with a
// TypeError: Chromium "Failed to fetch dynamically imported module", Firefox
// "error loading dynamically imported module", Safari "Importing a module
// script failed".
const MODULE_FETCH_FAILURE_PATTERN =
  /dynamically imported module|Importing a module script failed/u;

function cloneUserDataSnapshot(
  snapshot: PerpsUserDataSnapshot,
): PerpsUserDataSnapshot {
  return {
    positions: snapshot.positions.map((position) => ({
      ...position,
      leverage: { ...position.leverage },
      ...(position.cumulativeFunding && {
        cumulativeFunding: { ...position.cumulativeFunding },
      }),
      ...(position.takeProfitOrders && {
        takeProfitOrders: position.takeProfitOrders.map((order) => ({
          ...order,
        })),
      }),
      ...(position.stopLossOrders && {
        stopLossOrders: position.stopLossOrders.map((order) => ({
          ...order,
        })),
      }),
    })),
    orders: snapshot.orders.map((order) => ({ ...order })),
    accountState: {
      ...snapshot.accountState,
      ...(snapshot.accountState.subAccountBreakdown && {
        subAccountBreakdown: Object.fromEntries(
          Object.entries(snapshot.accountState.subAccountBreakdown).map(
            ([dex, balances]) => [dex, { ...balances }],
          ),
        ),
      }),
    },
    identity: {
      ...snapshot.identity,
      dexes: [...snapshot.identity.dexes],
    },
  };
}

/**
 * Maps an active provider mode to the corresponding exchange key used in the
 * AUS {@link PerpsWatchlistMarkets} schema.
 *
 * Returns `null` for modes that are not yet represented in the AUS schema
 * (e.g. `'aggregated'`), which signals callers to skip remote sync and fall
 * back to local state only.  Add new entries here as additional DEX providers
 * gain AUS watchlist support.
 *
 * @param activeProvider - The current active provider mode from controller state.
 * @returns The matching `PerpsWatchlistMarkets` key, or `null` if unsupported.
 */
export function resolveWatchlistExchangeKey(
  activeProvider: PerpsActiveProviderMode,
): keyof PerpsWatchlistMarkets | null {
  const map: Partial<
    Record<PerpsActiveProviderMode, keyof PerpsWatchlistMarkets>
  > = {
    hyperliquid: 'hyperliquid',
  };
  return map[activeProvider] ?? null;
}

/** A Core subscription whose cleanup survives automatic provider replacement. */
type RebindableProviderSubscription = {
  open: (provider: PerpsProvider) => () => void;
  unsubscribe: () => void;
};

/** Most fills kept to replay to a late `subscribeToOrderFills` reader. */
const FILLS_REPLAY_LIMIT = 2000;

/**
 * Fold a price delivery into the prices held for its channel: venues send only
 * the symbols that changed.
 *
 * @param held - Prices held so far.
 * @param next - The new delivery.
 * @returns Every symbol's latest price.
 */
function reducePrices(
  held: [PriceUpdate[]] | undefined,
  next: [PriceUpdate[]],
): [PriceUpdate[]] {
  if (!held) {
    return next;
  }
  const merged = new Map<string, PriceUpdate>();
  for (const price of [...held[0], ...next[0]]) {
    merged.set(`${price.providerId ?? ''}:${price.symbol}`, price);
  }
  return [[...merged.values()]];
}

/**
 * Fold a fills delivery into the snapshot replayed to late readers: the
 * venue's own snapshot with the fills that followed it, newest first. Nothing
 * is held before a snapshot, so a lone event is never replayed as history.
 *
 * @param held - The snapshot held so far.
 * @param next - The new delivery.
 * @returns The snapshot to hold.
 */
function reduceFills(
  held: OrderFillsDelivery | undefined,
  next: OrderFillsDelivery,
): OrderFillsDelivery | undefined {
  const [fills, isSnapshot, providerId] = next;
  const heldFills = held?.[0] ?? [];
  if (isSnapshot) {
    const otherVenues =
      providerId === undefined
        ? []
        : heldFills.filter((fill) => fill.providerId !== providerId);
    return [
      [...fills, ...otherVenues],
      true,
      otherVenues.length > 0 ? undefined : providerId,
    ];
  }
  return held
    ? [[...fills, ...heldFills].slice(0, FILLS_REPLAY_LIMIT), true, held[2]]
    : undefined;
}

type OrderFillsDelivery = Parameters<SubscribeOrderFillsParams['callback']>;

/** A watchlist toggle, recorded so it can be replayed onto a remote list. */
type WatchlistEdit = {
  network: 'testnet' | 'mainnet';
  symbol: string;
  add: boolean;
};

/**
 * Apply watchlist toggles, in order, on top of a watchlist.
 *
 * @param watchlist - The watchlist to start from.
 * @param watchlist.testnet - Testnet symbols.
 * @param watchlist.mainnet - Mainnet symbols.
 * @param edits - Toggles to apply.
 * @returns A new watchlist with the toggles applied.
 */
function applyWatchlistEdits(
  watchlist: { testnet: string[]; mainnet: string[] },
  edits: WatchlistEdit[],
): { testnet: string[]; mainnet: string[] } {
  const result = {
    testnet: [...watchlist.testnet],
    mainnet: [...watchlist.mainnet],
  };
  for (const { network, symbol, add } of edits) {
    const rest = result[network].filter(
      (marketSymbol) => marketSymbol !== symbol,
    );
    result[network] = add ? [...rest, symbol] : rest;
  }
  return result;
}

// PaymentToken: minimal interface for deposit flow (replaces mobile-only AssetType)

/**
 * Minimal payment token stored in PerpsController state.
 * Only required fields for identification, Perps balance detection, and analytics.
 */
export type SelectedPaymentTokenSnapshot = {
  description?: string;
  address: string;
  chainId: string;
  symbol?: string;
};

// Re-export error codes from separate file to avoid circular dependencies
export { PERPS_ERROR_CODES, type PerpsErrorCode } from './perpsErrorCodes.js';

/**
 * Initialization state enum for state machine tracking
 */
export enum InitializationState {
  Uninitialized = 'uninitialized',
  Initializing = 'initializing',
  Initialized = 'initialized',
  Failed = 'failed',
}

// Re-exported so consumers can keep importing these from the controller entry
// point; the canonical definitions live in the dependency-free constants module.
export {
  PerpsMode,
  DEFAULT_ORDER_BOOK_PREFERENCES,
  DEFAULT_PERPS_MODE,
  DEFAULT_PRO_LAYOUT_PREFERENCES,
  DEFAULT_SELECTED_ORDER_TYPE,
} from './constants/perpsConfig.js';
export type {
  OrderBookListCurrency,
  OrderBookListMetric,
  OrderBookPreferences,
  ProLayoutPreferences,
  ProOrdersSideFilter,
  ProOrdersSortDirection,
  ProOrdersSortField,
  ProPositionsSideFilter,
  ProPositionsSortDirection,
  ProPositionsSortField,
} from './constants/perpsConfig.js';

/**
 * State shape for PerpsController
 */
export type PerpsControllerState = {
  // Active provider
  activeProvider: PerpsActiveProviderMode;
  /**
   * Preferred default venue for aggregated-mode routing. The live
   * `effectiveProvider` may differ temporarily when this venue is unavailable.
   * Separate from `activeProvider`, which selects the provider *mode*
   * (direct single venue vs `aggregated`). Persisted.
   */
  defaultProvider: PerpsProviderType;
  /**
   * Live venue for implicit reads, streams and trade configurations, including
   * an in-memory fallback when the saved default is unavailable. Null while
   * initializing or switching providers/networks, and after disconnect.
   * Not persisted.
   */
  effectiveProvider: PerpsProviderType | null;
  /**
   * Whether `setDefaultProvider` explicitly saved a venue, even if it matched
   * the initial fallback. Persisted so migration can distinguish user intent
   * from an automatically persisted `defaultProvider` across cold starts.
   */
  hasExplicitDefaultProviderSelection: boolean;
  /**
   * Whether aggregated mode has established the default venue. Persisted so
   * re-enabling multi-provider mode after a rollback does not infer a new
   * default from a temporary direct-provider fallback. Not a user selection.
   */
  hasMigratedToMultiProvider: boolean;
  /**
   * Whether the user explicitly chose a direct `activeProvider`. Set by
   * `switchProvider` so ordinary initialization (network toggle, disconnect/
   * init, cold start) does not reinterpret the choice as unmigrated legacy
   * state and migrate it to `aggregated`. Persisted.
   */
  hasExplicitProviderSelection: boolean;
  isTestnet: boolean; // Dev toggle for testnet

  // Initialization state machine
  initializationState: InitializationState;
  initializationError: string | null;
  initializationAttempts: number;

  // Account data (persisted) - using HyperLiquid property names
  accountState: AccountState | null;

  // Perps balances per provider for portfolio display (historical data)
  // Aggregated mode writes one entry per available venue, keyed by provider
  // id. An entry's presence means the venue's balance was live as of
  // `lastUpdated`; a venue whose data becomes unavailable has its entry
  // removed rather than left looking live.
  perpsBalances: {
    [provider: string]: {
      totalBalance: string; // Current total account value (cash + positions) in USD
      unrealizedPnl: string; // Current P&L from open positions in USD
      /**
       * Confirmed amount that can leave this venue to the user's external
       * wallet, in USD. Absent until the venue's read confirmed it: loading,
       * uninitialized, or failed reads never expose `'0'` — the entry is
       * omitted until confirmed.
       */
      withdrawableBalance?: string;
      /** Legacy historical observation, absent from live account updates. */
      accountValue1dAgo?: string;
      lastUpdated: number; // Timestamp of last update
    };
  };

  /**
   * Per-venue account registration status, keyed by provider id.
   * Non-persisted and scoped to the selected wallet and network; cleared on
   * account switch, network change, and provider reset. Clients read it via
   * plain Redux selectors instead of driving imperative RPC lookups with
   * client-side retry loops.
   */
  exchangeAccountStatuses: Partial<
    Record<PerpsProviderType, ExchangeAccountStatusState>
  >;

  // Simple deposit state (transient, for UI feedback)
  depositInProgress: boolean;
  // Internal transaction id for the deposit transaction
  // We use this to fetch the bridge quotes and get the estimated time.
  lastDepositTransactionId: string | null;
  lastDepositResult: LastTransactionResult | null;

  // Simple withdrawal state (transient, for UI feedback)
  // Note: withdrawInProgress is now derived from withdrawalRequests having pending/bridging entries
  withdrawInProgress: boolean;
  lastWithdrawResult: LastTransactionResult | null;

  // FIFO guard for withdrawal completion matching.
  // Timestamp is persisted — survives app restarts so the hook skips
  // already-processed history entries even after relaunch.
  // TxHashes array is NOT persisted — it tracks completions within a
  // single session to prevent re-matching (direct completions,
  // same-millisecond API completions). Resets naturally on app restart;
  // the timestamp guard provides cross-restart protection.
  lastCompletedWithdrawalTimestamp: number | null;
  lastCompletedWithdrawalTxHashes: string[];

  // Withdrawal request tracking (persistent, for transaction history)
  withdrawalRequests: {
    id: string;
    amount: string;
    asset: string;
    accountAddress: string; // Account that initiated this withdrawal
    /**
     * Venue that initiated the withdrawal, captured before preparation.
     * Records created before multi-venue attribution omit it and are never
     * relabeled with a later default.
     */
    providerId?: PerpsProviderType;
    txHash?: string;
    timestamp: number;
    success: boolean;
    status: TransactionStatus;
    destination?: string;
    source?: string;
    transactionId?: string;
    withdrawalId?: string;
    depositId?: string;
  }[];

  // Withdrawal progress tracking (persistent across navigation)
  withdrawalProgress: {
    progress: number; // 0-100
    lastUpdated: number; // timestamp
    activeWithdrawalId: string | null; // ID of the withdrawal being tracked
  };

  // Deposit request tracking (persistent, for transaction history)
  depositRequests: {
    id: string;
    amount: string;
    asset: string;
    accountAddress: string; // Account that initiated this deposit
    /**
     * Venue whose deposit route was chosen, captured before preparation.
     * Records created before multi-venue attribution omit it and are never
     * relabeled with a later default.
     */
    providerId?: PerpsProviderType;
    txHash?: string;
    timestamp: number;
    success: boolean;
    status: TransactionStatus;
    destination?: string;
    source?: string;
    transactionId?: string;
    withdrawalId?: string;
    depositId?: string;
  }[];

  // Eligibility (Geo-Blocking). Derived from `perpsAccess` while it is set.
  isEligible: boolean;

  // Venue access for the selected wallet, from the backend access policy.
  // Null while the `perpsAccessEnabled` remote flag is off or no EVM wallet is selected.
  perpsAccess: PerpsAccess | null;

  // Tutorial/First time user tracking (per network)
  isFirstTimeUser: {
    testnet: boolean;
    mainnet: boolean;
  };

  // Notification tracking
  hasPlacedFirstOrder: {
    testnet: boolean;
    mainnet: boolean;
  };

  // Watchlist markets tracking (per network)
  watchlistMarkets: {
    testnet: string[]; // Array of watchlist market symbols for testnet
    mainnet: string[]; // Array of watchlist market symbols for mainnet
  };

  // Recently viewed markets tracking (per network, persisted)
  // Entries are ordered newest-first. TTL filtering and the 10-item cap
  // are applied on read in getRecentlyViewedMarkets / selectRecentlyViewedMarkets.
  recentlyViewedMarkets: {
    testnet: { symbol: string; viewedAt: number }[];
    mainnet: { symbol: string; viewedAt: number }[];
  };

  // Trade configurations per market (per network, per provider). Keyed by
  // provider first so leverage or margin mode saved on one venue never
  // applies to the same symbol on another venue.
  tradeConfigurations: {
    testnet: PerpsProviderTradeConfigurations;
    mainnet: PerpsProviderTradeConfigurations;
  };

  // Max slippage tolerance in basis points (e.g. 300 = 3%). Global user preference.
  maxSlippageBps?: number;

  // Market filter preferences (network-independent) - includes both sorting and filtering options
  marketFilterPreferences: {
    optionId: SortOptionId;
    direction: SortDirection;
  };

  // Pro-mode layout preferences (network-independent). Flat object that
  // persists across markets (unlike the per-market tradeConfigurations).
  proLayoutPreferences: ProLayoutPreferences;

  // Pro order-book display preferences (network-independent).
  orderBookPreferences: OrderBookPreferences;

  // Last selected order type, shared across markets and networks.
  selectedOrderType: OrderType;

  // Number of candles visible in Lite and Pro chart viewports.
  visibleCandleCount: number;

  // Perps interface mode (lite/pro), network-independent global preference.
  mode: PerpsMode;

  // Error handling
  lastError: string | null;
  lastUpdateTimestamp: number;

  // HIP-3 Configuration Version (incremented when HIP-3 remote flags change)
  // Used to trigger reconnection and cache invalidation in ConnectionManager
  hip3ConfigVersion: number;

  // Selected payment token for Perps order/deposit flow (null = Perps balance). Stored as Json (minimal shape: description, address, chainId).
  selectedPaymentToken: Json | null;

  // Cached market data from background preloading (REST snapshots, not WebSocket)
  // Keyed by "providerId:network" (e.g. 'hyperliquid:mainnet', 'lighter:testnet')
  cachedMarketDataByProvider: Record<
    string,
    {
      data: PerpsMarketData[];
      timestamp: number;
      sourceExpiresAt?: number;
      hip3ConfigVersion?: number;
      dexes?: string[];
    }
  >;

  // Cached user data from background preloading (REST snapshots, not WebSocket)
  // Keyed by "providerId:network". The entry carries the selected address and
  // exact HyperLiquid configuration identity, both validated before reads.
  cachedUserDataByProvider: Record<
    string,
    {
      positions: Position[];
      orders: Order[];
      accountState: AccountState | null;
      timestamp: number;
      address: string;
      hip3ConfigVersion?: number;
      dexes?: string[];
    }
  >;
};

/**
 * Get default PerpsController state
 *
 * To change the active provider, modify the `activeProvider` value below:
 * - 'hyperliquid': HyperLiquid provider (default, production)
 * - 'aggregated': Multi-provider aggregation mode
 *
 * @returns The default perps controller state.
 */
export const getDefaultPerpsControllerState = (): PerpsControllerState => ({
  activeProvider: 'hyperliquid',
  defaultProvider: 'hyperliquid',
  effectiveProvider: null,
  hasExplicitDefaultProviderSelection: false,
  hasMigratedToMultiProvider: false,
  hasExplicitProviderSelection: false,
  isTestnet: false, // Default to mainnet
  initializationState: InitializationState.Uninitialized,
  initializationError: null,
  initializationAttempts: 0,
  accountState: null,
  perpsBalances: {},
  exchangeAccountStatuses: {},
  depositInProgress: false,
  lastDepositResult: null,
  withdrawInProgress: false,
  lastDepositTransactionId: null,
  lastWithdrawResult: null,
  lastCompletedWithdrawalTimestamp: null,
  lastCompletedWithdrawalTxHashes: [],
  withdrawalRequests: [],
  withdrawalProgress: {
    progress: 0,
    lastUpdated: 0,
    activeWithdrawalId: null,
  },
  depositRequests: [],
  lastError: null,
  lastUpdateTimestamp: 0,
  isEligible: false,
  perpsAccess: null,
  isFirstTimeUser: {
    testnet: true,
    mainnet: true,
  },
  hasPlacedFirstOrder: {
    testnet: false,
    mainnet: false,
  },
  watchlistMarkets: {
    testnet: [],
    mainnet: [],
  },
  recentlyViewedMarkets: {
    testnet: [],
    mainnet: [],
  },
  tradeConfigurations: {
    testnet: {},
    mainnet: {},
  },
  marketFilterPreferences: {
    optionId: MARKET_SORTING_CONFIG.DefaultSortOptionId,
    direction: MARKET_SORTING_CONFIG.DefaultDirection,
  },
  proLayoutPreferences: { ...DEFAULT_PRO_LAYOUT_PREFERENCES },
  orderBookPreferences: { ...DEFAULT_ORDER_BOOK_PREFERENCES },
  selectedOrderType: DEFAULT_SELECTED_ORDER_TYPE,
  visibleCandleCount: VISIBLE_CANDLE_COUNT_CONFIG.Default,
  mode: DEFAULT_PERPS_MODE,
  hip3ConfigVersion: 0,
  selectedPaymentToken: null,
  cachedMarketDataByProvider: {},
  cachedUserDataByProvider: {},
});

/**
 * State metadata for the PerpsController
 */
const metadata: StateMetadata<PerpsControllerState> = {
  accountState: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  perpsBalances: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  exchangeAccountStatuses: {
    includeInStateLogs: false,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  isTestnet: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  activeProvider: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  defaultProvider: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  effectiveProvider: {
    includeInStateLogs: true,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  hasExplicitDefaultProviderSelection: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: false,
  },
  hasMigratedToMultiProvider: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: false,
  },
  hasExplicitProviderSelection: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: false,
  },
  initializationState: {
    includeInStateLogs: true,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  initializationError: {
    includeInStateLogs: true,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  initializationAttempts: {
    includeInStateLogs: true,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: false,
  },
  depositInProgress: {
    includeInStateLogs: true,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  lastDepositTransactionId: {
    includeInStateLogs: true,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  lastDepositResult: {
    includeInStateLogs: true,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  withdrawInProgress: {
    includeInStateLogs: true,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  lastWithdrawResult: {
    includeInStateLogs: true,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  lastCompletedWithdrawalTimestamp: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  lastCompletedWithdrawalTxHashes: {
    includeInStateLogs: false,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  withdrawalRequests: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  withdrawalProgress: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  depositRequests: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  lastError: {
    includeInStateLogs: false,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: false,
  },
  lastUpdateTimestamp: {
    includeInStateLogs: true,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: false,
  },
  isEligible: {
    includeInStateLogs: true,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  perpsAccess: {
    includeInStateLogs: true,
    persist: false,
    // Wallet address plus region and program status: kept out of Sentry.
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  isFirstTimeUser: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  hasPlacedFirstOrder: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  watchlistMarkets: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  recentlyViewedMarkets: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  tradeConfigurations: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  maxSlippageBps: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  marketFilterPreferences: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  proLayoutPreferences: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  orderBookPreferences: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  selectedOrderType: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  visibleCandleCount: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  mode: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  hip3ConfigVersion: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: false,
  },
  selectedPaymentToken: {
    includeInStateLogs: false,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  cachedMarketDataByProvider: {
    includeInStateLogs: false,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  cachedUserDataByProvider: {
    includeInStateLogs: false,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
};

export type PerpsControllerChaseOrderMaxDistanceReachedEvent = {
  type: 'PerpsController:chaseOrderMaxDistanceReached';
  payload: [ChaseOrderMaxDistanceReached];
};

/** PerpsController events. */
export type PerpsControllerEvents =
  | ControllerStateChangeEvent<'PerpsController', PerpsControllerState>
  | ControllerStateChangedEvent<'PerpsController', PerpsControllerState>
  | PerpsControllerChaseOrderMaxDistanceReachedEvent;

/**
 * The action which can be used to retrieve the state of the
 * {@link PerpsController}.
 */
export type PerpsControllerGetStateAction = ControllerGetStateAction<
  'PerpsController',
  PerpsControllerState
>;

/**
 * PerpsController actions
 */
export type PerpsControllerActions =
  | PerpsControllerGetStateAction
  | PerpsControllerMethodActions;

/**
 * PerpsController messenger constraints.
 * Includes both PerpsController's own actions/events and
 * allowed actions/events from external controllers.
 */
export type PerpsControllerMessenger = Messenger<
  'PerpsController',
  PerpsControllerActions | PerpsControllerAllowedActions,
  PerpsControllerEvents | PerpsControllerAllowedEvents
>;

/**
 * PerpsController options
 */
export type PerpsControllerOptions = {
  messenger: PerpsControllerMessenger;
  state?: Partial<PerpsControllerState>;
  clientConfig?: PerpsControllerConfig;
  /**
   * Platform-specific dependencies (required)
   * Provides logging, metrics, tracing, stream management, and rewards.
   * Cross-controller communication uses the messenger pattern.
   * Must be provided by the platform (mobile/extension) at instantiation time.
   */
  infrastructure: PerpsPlatformDependencies;
  /**
   * When true, defers the initial eligibility (geolocation) check until
   * `startEligibilityMonitoring()` is called. This prevents the eager
   * geolocation fetch from firing during wallet onboarding (privacy compliance).
   */
  deferEligibilityCheck?: boolean;
};

type BlockedRegionList = {
  list: string[];
  source: 'remote' | 'fallback';
};

type UserSnapshotContext = {
  provider: PerpsProvider;
  standaloneProvider: HyperLiquidProvider | null;
  address: string;
  isTestnet: boolean;
  hip3ConfigVersion: number;
  expectedDexes: string[];
  isCurrent: () => boolean;
};

/**
 * Number of public trades `getPublicTrades` returns when no limit is given.
 */
const PUBLIC_TRADES_DEFAULT_LIMIT = 50;

/**
 * `subscribeTo*` streams that span every venue in aggregated mode. The others
 * follow the default provider unless they name one.
 */
const ALL_VENUE_STREAMS = new Set([
  'account',
  'chaseOrderLists',
  'orderFills',
  'orders',
  'positions',
  'prices',
]);

/** `subscribeTo*` streams that read an account rather than a market. */
const ACCOUNT_STREAMS = new Set([
  'account',
  'availableToTrade',
  'chaseOrderLists',
  'feeRates',
  'liveTwapOrders',
  'marginAdjustmentLimits',
  'oiCaps',
  'orderFills',
  'orders',
  'positions',
  'tradingAgentValidity',
  'twapOrders',
]);

/**
 * Provider part of the key of a channel subscribed while no provider is
 * active. The channel opens on the next successful initialization.
 */
const PENDING_PROVIDER_CHANNEL_ID = 'pending';

const MESSENGER_EXPOSED_METHODS = [
  'approveSubscriptionBuilderFee',
  'calculateFees',
  'calculateLiquidationPrice',
  'calculateMaintenanceMargin',
  'cancelOrder',
  'cancelOrders',
  'clearAgentSigners',
  'clearAttributionContext',
  'clearDepositResult',
  'clearPendingTradeConfiguration',
  'clearPendingTransactionRequests',
  'clearWithdrawResult',
  'closePosition',
  'closePositions',
  'completeWithdrawalFromHistory',
  'depositWithConfirmation',
  'depositWithOrder',
  'disconnect',
  'editOrder',
  'fetchHistoricalCandles',
  'flipPosition',
  'getAccountState',
  'getAccountSupport',
  'getExchangeAccountStatus',
  'refreshVenueAccount',
  'getDepositDescriptor',
  'getWithdrawRequiredAsset',
  'updateDepositAmount',
  'isDepositAccountCreation',
  'getMaxDepositAmount',
  'getActiveProvider',
  'getActiveProviderOrNull',
  'resolveWithdrawalRoute',
  'getAttributionContext',
  'getAvailableDexs',
  'getBlockExplorerUrl',
  'getCachedMarketDataForActiveProvider',
  'getCachedUserDataForActiveProvider',
  'getChaseOrders',
  'getChaseOrderOwnership',
  'reconcileChaseOrderCancellation',
  'getTwapOrders',
  'getUserDataSnapshot',
  'getCurrentNetwork',
  'getFunding',
  'getHistoricalPortfolio',
  'getMarketCategories',
  'getMarketDataWithPrices',
  'getMarketFilterPreferences',
  'getMarkets',
  'getMarginMode',
  'getMaxLeverage',
  'getOpenOrders',
  'getOrderBookGrouping',
  'getOrderBookPreferences',
  'getOrderCapabilities',
  'getMarginModeLock',
  'getMarginAdjustmentLimits',
  'getMarketMeta',
  'getScalePriceLadder',
  'getOrderFills',
  'getOrders',
  'getPendingManualRecoveries',
  'getPendingTradeConfiguration',
  'getPositions',
  'getProviderHealth',
  'getPublicTrades',
  'getStreamSnapshot',
  'getSelectedOrderType',
  'getRecoveredDispatches',
  'getAttachedOrderGroups',
  'reviewAttachedOrderGroups',
  'getScaleOrderGroups',
  'reviewScaleOrderGroups',
  'reconcileRecoveredDispatches',
  'reviewRecoveryVenue',
  'resolveRecoveryProtection',
  'acknowledgeRecoveredDispatch',
  'getTradeConfiguration',
  'getRecentlyViewedMarkets',
  'getVisibleCandleCount',
  'getWatchlistMarkets',
  'getWebSocketConnectionState',
  'getWithdrawalProgress',
  'getWithdrawalRoutes',
  'init',
  'invalidateSubscriptionBenefits',
  'isCurrentlyReinitializing',
  'isFirstTimeUserOnCurrentNetwork',
  'isWatchlistMarket',
  'markFirstOrderCompleted',
  'markTutorialCompleted',
  'placeOrder',
  'prepareTradingWallet',
  'previewPositionModify',
  'estimateCrossLiquidation',
  'reconnect',
  'recordMarketViewed',
  'refreshEligibility',
  'replacePositionTPSLLeg',
  'resetFirstTimeUserState',
  'resetSelectedPaymentToken',
  'resubscribeStreams',
  'getMaxSlippage',
  'setMaxSlippage',
  'setOrderBookPreferences',
  'getProLayoutPreferences',
  'setProLayoutPreferences',
  'setPerpsMode',
  'setSelectedOrderType',
  'saveMarginMode',
  'saveMarketFilterPreferences',
  'saveOrderBookGrouping',
  'savePendingTradeConfiguration',
  'saveTradeConfiguration',
  'setAgentSigner',
  'setAttributionContext',
  'setDefaultProvider',
  'setLiveDataConfig',
  'setSelectedPaymentToken',
  'setVisibleCandleCount',
  'startEligibilityMonitoring',
  'startMarketDataPreload',
  'stopEligibilityMonitoring',
  'stopMarketDataPreload',
  'submitLighterTransfer',
  'subscribeToAccount',
  'subscribeToAvailableToTrade',
  'subscribeToCandles',
  'subscribeToChaseOrderLists',
  'subscribeToConnectionLatency',
  'subscribeToConnectionState',
  'subscribeToFeeRates',
  'subscribeToLiveTwapOrders',
  'subscribeToMarginAdjustmentLimits',
  'subscribeToMarketMeta',
  'subscribeToOICaps',
  'subscribeToOrderBook',
  'subscribeToOrderFills',
  'subscribeToOrders',
  'subscribeToPositions',
  'subscribeToPrices',
  'subscribeToProviderHealth',
  'subscribeToPublicTrades',
  'subscribeToTradingAgentValidity',
  'subscribeToTwapOrders',
  'suspendChaseOrders',
  'switchProvider',
  'toggleTestnet',
  'toggleWatchlistMarket',
  'updateMargin',
  'updatePositionTPSL',
  'updateWithdrawalProgress',
  'updateWithdrawalStatus',
  'validateClosePosition',
  'validateOrder',
  'validateWithdrawal',
  'withdraw',
] as const;

/**
 * PerpsController - Protocol-agnostic perpetuals trading controller
 *
 * Provides a unified interface for perpetual futures trading across multiple protocols.
 * Features dual data flow architecture:
 * - Trading actions use Redux for persistence and optimistic updates
 * - Live data uses direct callbacks for maximum performance
 */
export class PerpsController extends BaseController<
  'PerpsController',
  PerpsControllerState,
  PerpsControllerMessenger
> {
  protected providers: Map<PerpsProviderType, PerpsProvider>;

  protected isInitialized = false;

  #initializationPromise: Promise<void> | null = null;

  // Actions that saw a disconnect wait here for the client's follow-up init().
  readonly #initializationStartWaiters = new Set<() => void>();

  #isReinitializing = false;

  #reinitializationOperationPromise: Promise<void> | null = null;

  #disconnectOperationPromise: Promise<void> | null = null;

  #lighterRegistrationPromise: Promise<void> | null = null;

  // Why the last Lighter module load failed, for switchProvider('lighter').
  #lighterLoadError: string | null = null;

  protected blockedRegionList: BlockedRegionList = {
    list: [],
    source: 'fallback',
  };

  /**
   * Version counter for blocked region list.
   * Used to prevent race conditions where stale eligibility checks
   * (started with fallback config) overwrite results from newer checks
   * (started with remote config).
   */
  #blockedRegionListVersion = 0;

  // Store HIP-3 configuration (mutable for runtime updates from remote flags)
  #hip3Enabled: boolean;

  #hip3AllowlistMarkets: string[];

  #hip3BlocklistMarkets: string[];

  #hip3ConfigSource: 'remote' | 'fallback' = 'fallback';

  // Optional client override for the max market-vs-oracle price deviation before a
  // market is reported untradable (PriceUpdate.isTradable). Protocol-agnostic: passed
  // through to each provider, which applies its own default when this is undefined.
  readonly #priceDeviationLimit?: number;

  /**
   * Transient UTM / discovery attribution context.
   * Held in-memory only (never persisted in PerpsControllerState) and merged
   * into analytics event properties via {@link mergeAttributionContext}.
   */
  #attributionContext: PerpsAttributionContext = {};

  /**
   * Check if the Lighter provider is enabled.
   *
   * Local override (`providerCredentials.lighter.enabled`) wins; otherwise
   * the remote `perpsLighterProviderEnabled` feature flag decides — but only
   * for clients that wired the venue signer bridge. A remote flag must not
   * be able to register a trading provider the client never mounted a
   * signer for (the gates would otherwise split between core and client).
   *
   * @returns True if the condition is met.
   */
  #isLighterProviderEnabled(): boolean {
    const lighter = this.#options.clientConfig?.providerCredentials?.lighter;

    if (lighter?.enabled) {
      return true;
    }
    if (!lighter?.signerBridge) {
      return false;
    }

    try {
      const remoteState = this.messenger.call(
        'RemoteFeatureFlagController:getState',
      );
      const remoteFlag =
        remoteState.remoteFeatureFlags?.perpsLighterProviderEnabled;

      if (isVersionGatedFeatureFlag(remoteFlag)) {
        const validated =
          this.#options.infrastructure.featureFlags.validateVersionGated(
            remoteFlag,
          );
        return validated ?? false;
      }

      return false;
    } catch {
      return false;
    }
  }

  /**
   * Whether the `perpsAccessEnabled` remote flag is on (boolean or
   * version-gated).
   *
   * @returns True when venue access comes from the backend policy.
   */
  #isPerpsAccessEnabled(): boolean {
    try {
      const flag = this.messenger.call('RemoteFeatureFlagController:getState')
        .remoteFeatureFlags?.perpsAccessEnabled;
      if (typeof flag === 'boolean') {
        return flag;
      }
      if (isVersionGatedFeatureFlag(flag)) {
        return (
          this.#options.infrastructure.featureFlags.validateVersionGated(
            flag,
          ) ?? false
        );
      }
      return false;
    } catch {
      return false;
    }
  }

  /** Stop the background access refresh along with base cleanup. */
  protected override destroy(): void {
    if (this.#perpsAccessRefreshTimer) {
      clearInterval(this.#perpsAccessRefreshTimer);
      this.#perpsAccessRefreshTimer = null;
    }
    super.destroy();
  }

  #getAccessNetwork(): PerpsAccessNetwork {
    return this.state.isTestnet ? 'testnet' : 'mainnet';
  }

  #getSelectedAccessAddress(): Hex | undefined {
    if (this.#selectedTradingAddress === null) {
      return undefined;
    }
    const address = getSelectedEvmAccountFromMessenger(this.messenger)?.address;
    return address?.startsWith('0x') ? (address as Hex) : undefined;
  }

  /** Start access resolution at construction when the flag is already on. */
  #startPerpsAccess(): void {
    this.#perpsAccessFlagEnabled = this.#isPerpsAccessEnabled();
    if (this.#perpsAccessFlagEnabled) {
      this.#enablePerpsAccess();
    }
  }

  #enablePerpsAccess(): void {
    this.#applyInitialPerpsAccess();
    if (!this.#perpsAccessRefreshTimer) {
      const timer = setInterval(
        () => this.#refreshPerpsAccessInBackground(),
        PERPS_ACCESS_CONFIG.RefreshIntervalMs,
      );
      // A background refresh must not keep a Node process alive.
      if (typeof timer === 'object') {
        timer.unref?.();
      }
      this.#perpsAccessRefreshTimer = timer;
    }
    this.#refreshPerpsAccessInBackground({ forceFetch: true });
  }

  #onPerpsAccessFlagChange(): void {
    const enabled = this.#isPerpsAccessEnabled();
    if (enabled === this.#perpsAccessFlagEnabled) {
      return;
    }
    this.#perpsAccessFlagEnabled = enabled;
    if (enabled) {
      this.#enablePerpsAccess();
      return;
    }
    if (this.#perpsAccessRefreshTimer) {
      clearInterval(this.#perpsAccessRefreshTimer);
      this.#perpsAccessRefreshTimer = null;
    }
    this.#perpsAccessGeneration += 1;
    this.#perpsAccessNetwork = null;
    this.#applyPerpsAccess(null);
    this.refreshEligibility().catch(() => undefined);
  }

  /**
   * Apply access without waiting: the cached policy's region venues when it is
   * fresh, with program venues as `view` until the wallet's enrollment is
   * known; otherwise every venue as `view` until the fallback answers.
   */
  #applyInitialPerpsAccess(): void {
    const address = this.#getSelectedAccessAddress();
    if (!address) {
      this.#applyPerpsAccess(null);
      return;
    }
    const record = this.#perpsAccessService.readCached(
      this.#getAccessNetwork(),
    );
    const programVenueKeys = new Set(
      record?.policy.programs.flatMap((program) =>
        program.venues.map((venue) =>
          getVenueKey(venue.providerId, venue.marketSource),
        ),
      ),
    );
    const venues =
      record && this.#perpsAccessService.isFresh(record)
        ? record.policy.venues.map((venue) =>
            programVenueKeys.has(
              getVenueKey(venue.providerId, venue.marketSource),
            )
              ? { ...venue, access: 'view' as const }
              : venue,
          )
        : getFallbackVenues({
            isRegionAllowed: false,
            hyperLiquidDexes: this.#getConfiguredHyperLiquidDexes() ?? [],
            isLighterEnabled: this.#isLighterProviderEnabled(),
          });
    this.#applyPerpsAccess({ address, venues: [...venues] });
  }

  #refreshPerpsAccessInBackground(options?: { forceFetch?: boolean }): void {
    if (!this.#perpsAccessFlagEnabled) {
      return;
    }
    this.#refreshPerpsAccess(options).catch((error: unknown) => {
      this.#logError(
        ensureError(error, 'PerpsController.refreshPerpsAccess'),
        this.#getErrorContext('refreshPerpsAccess'),
      );
    });
  }

  async #refreshPerpsAccess({
    forceFetch = false,
  }: { forceFetch?: boolean } = {}): Promise<void> {
    this.#perpsAccessGeneration += 1;
    const resolution = this.#resolvePerpsAccess(
      this.#perpsAccessGeneration,
      forceFetch,
    );
    this.#perpsAccessResolution = resolution;
    try {
      await resolution;
    } finally {
      if (this.#perpsAccessResolution === resolution) {
        this.#perpsAccessResolution = null;
      }
    }
  }

  /**
   * Wait for access before creating providers. A new network fetches its
   * policy first; otherwise an in-flight resolution is awaited.
   */
  async #awaitPerpsAccessForInitialization(): Promise<void> {
    if (!this.#perpsAccessFlagEnabled) {
      return;
    }
    try {
      if (this.#perpsAccessNetwork !== this.#getAccessNetwork()) {
        this.#applyInitialPerpsAccess();
        await this.#withAccessWaitLimit(
          this.#refreshPerpsAccess({ forceFetch: true }),
        );
        return;
      }
      const resolution = this.#perpsAccessResolution;
      if (resolution) {
        await this.#withAccessWaitLimit(resolution);
      }
    } catch (error) {
      this.#logError(
        ensureError(error, 'PerpsController.awaitPerpsAccess'),
        this.#getErrorContext('awaitPerpsAccess'),
      );
    }
  }

  /**
   * Wait for an access resolution for at most the initialization limit. The
   * interim access stays applied; a later result rebuilds providers if needed.
   *
   * @param resolution - Resolution to wait for.
   */
  async #withAccessWaitLimit(resolution: Promise<void>): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        resolution,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, PERPS_ACCESS_CONFIG.InitializationWaitMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Resolve `perpsAccess` for the selected wallet. Drops the result when a
   * newer resolution, a network switch or a flag change superseded it.
   *
   * @param generation - Generation this resolution belongs to.
   * @param forceFetch - Fetch the policy even if one was fetched recently.
   */
  async #resolvePerpsAccess(
    generation: number,
    forceFetch: boolean,
  ): Promise<void> {
    const network = this.#getAccessNetwork();
    this.#perpsAccessNetwork = network;
    const address = this.#getSelectedAccessAddress();
    const isCurrent = (): boolean =>
      generation === this.#perpsAccessGeneration &&
      this.#perpsAccessFlagEnabled &&
      this.#getAccessNetwork() === network &&
      this.#getSelectedAccessAddress()?.toLowerCase() ===
        address?.toLowerCase();

    if (!this.#eligibilityCheckDeferred) {
      await this.#perpsAccessService.refresh(network, { force: forceFetch });
    }
    if (!isCurrent()) {
      return;
    }
    if (!address) {
      this.#applyPerpsAccess(null);
      return;
    }
    const record = await this.#perpsAccessService.loadCached(network);
    const venues =
      record && this.#perpsAccessService.isFresh(record)
        ? record.policy.venues
        : await this.#getFallbackAccessVenues();
    if (!isCurrent()) {
      return;
    }

    // A stale policy still supplies its programs, so an enrolled wallet keeps
    // its program venues and the fallback never opens the global book to it.
    const programs = record?.policy.programs ?? [];
    const enrollments: Record<string, PerpsEnrollment> = {};
    const positionVenueKeys = new Set<string>();
    await Promise.all(
      programs.map(async (program) => {
        const [venue] = program.venues;
        const provider = venue
          ? this.#getAccessReadProvider(venue.providerId)
          : undefined;
        const readEnrollment = provider?.getEnrollment?.bind(provider);
        enrollments[program.id] = await this.#perpsAccessService.getEnrollment({
          network,
          address,
          programId: program.id,
          read:
            venue && provider && readEnrollment
              ? (): Promise<PerpsEnrollment> =>
                  this.#trackAccessRead(
                    provider,
                    readEnrollment(address, venue),
                  )
              : undefined,
        });
        if (enrollments[program.id] === 'none' && provider) {
          for (const key of await this.#readProgramPositionVenueKeys(
            network,
            provider,
            address,
            program.id,
            program.venues,
          )) {
            positionVenueKeys.add(key);
          }
        }
      }),
    );
    if (!isCurrent()) {
      return;
    }
    this.#applyPerpsAccess(
      resolvePerpsAccess({
        address,
        venues,
        programs,
        enrollments,
        positionVenueKeys,
      }),
    );
  }

  /**
   * Today's venues, used when no policy younger than its TTL is available:
   * tradable in an allowed region, `view` when blocked or unknown.
   *
   * @returns Fallback venues.
   */
  async #getFallbackAccessVenues(): Promise<PerpsVenueAccess[]> {
    let isRegionAllowed = false;
    if (!this.#eligibilityCheckDeferred) {
      try {
        const geoLocation = await this.messenger.call(
          'GeolocationController:getGeolocation',
        );
        isRegionAllowed =
          geoLocation !== 'UNKNOWN' &&
          (await this.#eligibilityService.checkEligibility({
            blockedRegions: this.blockedRegionList.list,
            geoLocation,
          }));
      } catch (error) {
        this.#logError(
          ensureError(error, 'PerpsController.getFallbackAccessVenues'),
          this.#getErrorContext('getFallbackAccessVenues'),
        );
      }
    }
    return getFallbackVenues({
      isRegionAllowed,
      hyperLiquidDexes: this.#getConfiguredHyperLiquidDexes() ?? [],
      isLighterEnabled: this.#isLighterProviderEnabled(),
    });
  }

  #getAccessReadProvider(
    providerId: PerpsProviderType,
  ): PerpsProvider | undefined {
    return (
      this.providers.get(providerId) ??
      (providerId === 'hyperliquid'
        ? this.#getOrCreateStandaloneProvider()
        : undefined)
    );
  }

  async #trackAccessRead<Result>(
    provider: PerpsProvider,
    operation: Promise<Result>,
  ): Promise<Result> {
    return provider === this.#standaloneProvider
      ? this.#trackStandaloneProviderOperation(provider, operation)
      : operation;
  }

  /**
   * Program venues where the wallet holds positions. A failed read counts as
   * positions on every program venue, so it can only make them view-only.
   *
   * @param network - Network.
   * @param provider - Provider serving the program venues.
   * @param address - Wallet address.
   * @param programId - Program id.
   * @param programVenues - The program's venues.
   * @returns Venue keys (`getVenueKey`) with positions.
   */
  async #readProgramPositionVenueKeys(
    network: PerpsAccessNetwork,
    provider: PerpsProvider,
    address: Hex,
    programId: string,
    programVenues: readonly PerpsVenueAccess[],
  ): Promise<string[]> {
    const programKeys = new Set(
      programVenues.map((venue) =>
        getVenueKey(venue.providerId, venue.marketSource),
      ),
    );
    return this.#perpsAccessService.getPositionVenueKeys({
      network,
      address,
      programId,
      fallback: [...programKeys],
      read: async () => {
        const positions = await this.#trackAccessRead(
          provider,
          provider.getPositions({ standalone: true, userAddress: address }),
        );
        return positions.flatMap((position) => {
          const key = getVenueKey(
            position.providerId ?? provider.protocolId,
            parseAssetName(position.symbol).dex,
          );
          return programKeys.has(key) ? [key] : [];
        });
      },
    });
  }

  #applyPerpsAccess(next: PerpsAccess | null): void {
    if (!isSamePerpsAccess(this.state.perpsAccess, next)) {
      this.update((state) => {
        state.perpsAccess = next && {
          address: next.address,
          venues: next.venues.map((venue) => ({ ...venue })),
        };
        state.isEligible =
          next?.venues.some((venue) => venue.access === 'trade') ?? false;
      });
    }
    this.#syncProvidersWithAccess();
  }

  /**
   * Whether access allows a provider to exist. HyperLiquid always exists: the
   * active and aggregated providers require it and it enforces access itself.
   * Another provider needs a venue, and without `setAccess` (no fence) every
   * venue must be listed and tradable, so it is removed when access narrows.
   *
   * @param providerId - Provider id.
   * @param hasFence - Whether the provider implements `setAccess`.
   * @returns True when the provider may be created.
   */
  #isProviderPermittedByAccess(
    providerId: PerpsProviderType,
    hasFence: boolean,
  ): boolean {
    if (!this.#perpsAccessFlagEnabled || providerId === 'hyperliquid') {
      return true;
    }
    const access = this.state.perpsAccess;
    if (!access || getProviderVenues(access, providerId).length === 0) {
      return false;
    }
    return hasFence || isProviderFullyOpen(access, providerId);
  }

  #providerSetNeedsRebuild(): boolean {
    for (const [providerId, provider] of this.providers) {
      if (
        !this.#isProviderPermittedByAccess(
          providerId,
          typeof provider.setAccess === 'function',
        )
      ) {
        return true;
      }
    }
    for (const [providerId, hasFence] of this.#providersExcludedByAccess) {
      if (this.#isProviderPermittedByAccess(providerId, hasFence)) {
        return true;
      }
    }
    return false;
  }

  #handAccessToProviders(): void {
    const access = this.state.perpsAccess;
    for (const provider of this.providers.values()) {
      provider.setAccess?.(access);
    }
    const standaloneProvider: PerpsProvider | null = this.#standaloneProvider;
    standaloneProvider?.setAccess?.(access);
  }

  /**
   * Hand the current access to every provider, and rebuild the providers when
   * access adds or removes one.
   */
  #syncProvidersWithAccess(): void {
    this.#handAccessToProviders();
    if (
      !this.isInitialized ||
      this.isCurrentlyReinitializing() ||
      this.#disconnectOperationPromise ||
      !this.#providerSetNeedsRebuild()
    ) {
      return;
    }
    const completeReinitialization = this.#beginReinitialization();
    this.isInitialized = false;
    this.#initializationPromise = null;
    this.#initWithoutDisconnectWait(true)
      .catch((error: unknown) => {
        this.#logError(
          ensureError(error, 'PerpsController.perpsAccessRebuild'),
          this.#getErrorContext('perpsAccessRebuild'),
        );
      })
      .finally(completeReinitialization);
  }

  /**
   * Active provider instance for routing operations.
   * When activeProvider is 'hyperliquid' or 'lighter': points to specific provider directly
   * When activeProvider is 'aggregated': points to AggregatedPerpsProvider wrapper
   */
  protected activeProviderInstance: PerpsProvider | null = null;

  /**
   * Cached standalone provider for pre-initialization discovery queries.
   * Avoids creating a new HyperLiquidProvider (and potentially leaking WebSocket
   * connections) on every standalone call from the preload cycle.
   */
  #standaloneProvider: HyperLiquidProvider | null = null;

  #handlersRegistered = false;

  // HyperLiquid agent bindings made through setAgentSigner, kept across
  // provider instances; they answer before the host's getAgentSigner.
  readonly #agentBindings: AgentBindings;

  #standaloneProviderIsTestnet: boolean | null = null;

  #standaloneProviderHip3Version: number | null = null;

  readonly #standaloneProviderOperations = new Map<
    PerpsProvider,
    Set<Promise<unknown>>
  >();

  #eligibilityCheckDeferred: boolean;

  /**
   * Serial promise queue for all AUS watchlist operations (hydration and
   * individual toggles).  Chaining every operation onto this field ensures
   * that:
   *
   * - A toggle that fires immediately after init() always runs *after* the
   *   init hydration finishes (Bug 3).
   * - A hydration started by a re-initialization (`toggleTestnet`,
   *   `switchProvider`) waits for earlier toggles' writes, so its read sees
   *   them instead of overwriting them.
   * - Concurrent toggles are serialised so the last PUT reflects all changes
   *   rather than racing with each other (Bug 4).
   *
   * Errors from individual operations are swallowed inside the queue so that
   * a failed operation does not stall subsequent ones.
   */
  #ausQueue: Promise<void> = Promise.resolve();

  /**
   * Toggles made while an AUS hydration is queued or in flight, one list per
   * hydration. They are replayed onto the remote watchlist when it arrives,
   * so a late read does not drop changes the user already sees.
   */
  readonly #watchlistEditsDuringHydration = new Set<WatchlistEdit[]>();

  // Live chase lists waiting to hear which chase cancels succeeded.
  readonly #chaseCancellationListeners = new Set<
    (canceled: CanceledChaseOrder) => void
  >();

  /**
   * Latest toggle per network and saved reference whose write is pending.
   * Grouped and symbol-only calls can overlap on a legacy reference.
   */
  readonly #pendingWatchlistToggles = new Map<string, symbol>();

  /**
   * Removals a failed toggle could not undo because a newer pending toggle
   * owned one of its references. The newer toggle undoes them if it fails too.
   */
  readonly #deferredWatchlistRestores = new Map<
    symbol,
    { entries: readonly string[]; snapshot: readonly string[] }[]
  >();

  /**
   * References an older toggle added but failed to write while a newer
   * toggle owned them. Remote storage never held them, so the newer toggle
   * must not restore them if it fails too.
   */
  readonly #unpersistedWatchlistAdds = new Map<symbol, Set<string>>();

  #userDiskWrite: Promise<void> = Promise.resolve();

  readonly #providerSubscriptions = new Set<RebindableProviderSubscription>();

  /** The shared stream layer behind every `subscribeTo*` method. */
  readonly #streams = new StreamChannelManager({
    subscribeToConnectionState: (listener): (() => void) =>
      this.subscribeToConnectionState(listener),
    onError: (error): void =>
      this.#logError(
        ensureError(error, 'PerpsController.streams'),
        this.#getErrorContext('streams'),
      ),
  });

  readonly #providerChannelIds = new WeakMap<PerpsProvider, number>();

  /**
   * Channel sources being opened. Their provider subscriptions are not
   * tracked for aggregated rebinding: the channel rebinds them itself.
   */
  #openingChannelSources = 0;

  #nextProviderChannelId = 0;

  // A failed automatic rollback does not end the consumers' subscription context.
  #hasPendingSubscriptionRecovery = false;

  // Store options for dependency injection (allows core package to inject platform-specific services)
  readonly #options: PerpsControllerOptions;

  // Service instances (instantiated with platform dependencies)
  readonly #tradingService: TradingService;

  readonly #marketDataService: MarketDataService;

  readonly #accountService: AccountService;

  readonly #eligibilityService: EligibilityService;

  readonly #perpsAccessService: PerpsAccessService;

  // Bumped by each access resolution; a late result for an older one is dropped.
  #perpsAccessGeneration = 0;

  #perpsAccessResolution: Promise<void> | null = null;

  #perpsAccessNetwork: PerpsAccessNetwork | null = null;

  #perpsAccessFlagEnabled = false;

  #perpsAccessRefreshTimer: ReturnType<typeof setInterval> | null = null;

  // Providers left out by access at the last initialization, with whether
  // the provider enforces access itself (`setAccess`).
  readonly #providersExcludedByAccess = new Map<PerpsProviderType, boolean>();

  readonly #dataLakeService: DataLakeService;

  readonly #lighterNotificationEnrollmentService: LighterNotificationEnrollmentService;

  readonly #depositService: DepositService;

  readonly #featureFlagConfigurationService: FeatureFlagConfigurationService;

  readonly #rewardsIntegrationService: RewardsIntegrationService;

  readonly #publishChaseOrderMaxDistanceReached = (
    event: ChaseOrderMaxDistanceReached,
  ): void => {
    this.messenger.publish(
      'PerpsController:chaseOrderMaxDistanceReached',
      event,
    );
  };

  /** Hands a waiting Chase's settle push to the analytics owner.
   *
   * @param event - The settle push from the provider.
   */
  readonly #onWaitingChaseSettled = (event: WaitingChaseSettled): void => {
    this.#tradingService.handleWaitingChaseSettled(event);
  };

  constructor({
    messenger,
    state = {},
    clientConfig = {},
    infrastructure,
    deferEligibilityCheck = false,
  }: PerpsControllerOptions) {
    super({
      name: 'PerpsController',
      metadata,
      messenger,
      state: {
        ...getDefaultPerpsControllerState(),
        ...state,
        // A live routing decision must never be restored from a snapshot.
        effectiveProvider: null,
        // Access is resolved for the current wallet, never restored.
        perpsAccess: null,
      },
    });

    this.#eligibilityCheckDeferred = deferEligibilityCheck;

    // Store options for dependency injection
    this.#options = {
      messenger,
      state,
      clientConfig,
      infrastructure,
    };
    this.#agentBindings = new AgentBindings(
      clientConfig?.providerCredentials?.hyperliquid?.getAgentSigner,
    );

    // Instantiate services with platform dependencies
    // Services that need cross-controller access receive the messenger
    this.#tradingService = new TradingService(infrastructure);
    this.#marketDataService = new MarketDataService({
      ...infrastructure,
      terminalMarketService:
        infrastructure.terminalMarketService ??
        (infrastructure.terminalApi?.marketDataUrl ||
        infrastructure.terminalApiUrl ||
        infrastructure.terminalApi?.globalSnapshotUrl
          ? new TerminalMarketService(infrastructure)
          : undefined),
    });
    this.#accountService = new AccountService(infrastructure, messenger);
    this.#eligibilityService = new EligibilityService(infrastructure);
    this.#perpsAccessService = new PerpsAccessService(infrastructure);
    this.#dataLakeService = new DataLakeService(infrastructure, messenger);
    this.#lighterNotificationEnrollmentService =
      new LighterNotificationEnrollmentService(infrastructure, messenger);
    this.#depositService = new DepositService(infrastructure, messenger);
    this.#featureFlagConfigurationService = new FeatureFlagConfigurationService(
      infrastructure,
    );
    this.#rewardsIntegrationService = new RewardsIntegrationService(
      infrastructure,
      messenger,
    );

    // Set HIP-3 fallback configuration from client (will be updated if remote flags available)
    this.#hip3Enabled = clientConfig.fallbackHip3Enabled ?? false;
    this.#hip3AllowlistMarkets = [
      ...(clientConfig.fallbackHip3AllowlistMarkets ?? []),
    ];
    this.#hip3BlocklistMarkets = [
      ...(clientConfig.fallbackHip3BlocklistMarkets ?? []),
    ];
    this.#priceDeviationLimit = clientConfig.fallbackPriceDeviationLimit;

    // Immediately set the fallback region list since RemoteFeatureFlagController is empty by default and takes a moment to populate.
    this.setBlockedRegionList(
      clientConfig.fallbackBlockedRegions ?? [],
      'fallback',
    );

    /**
     * Immediately read current state to catch any flags already loaded
     * This is necessary to avoid race conditions where the RemoteFeatureFlagController fetches flags
     * before the PerpsController initializes its RemoteFeatureFlagController subscription.
     *
     * We still subscribe in case the RemoteFeatureFlagController is not yet populated and updates later.
     */
    try {
      const currentRemoteFeatureFlagState = this.messenger.call(
        'RemoteFeatureFlagController:getState',
      );

      this.refreshEligibilityOnFeatureFlagChange(currentRemoteFeatureFlagState);
    } catch (error) {
      // If we can't read the remote feature flags at construction time, we'll rely on:
      // 1. The fallback blocked regions already set above
      // 2. The subscription to catch updates when RemoteFeatureFlagController is ready
      this.#logError(
        ensureError(error, 'PerpsController.constructor'),
        this.#getErrorContext('constructor', {
          operation: 'readRemoteFeatureFlags',
        }),
      );
    }

    // Subscribe for the full controller lifetime — intentionally not stored;
    // geo-blocking and HIP-3 flag propagation must remain active across
    // disconnect → reconnect cycles and must never be torn down.
    this.messenger.subscribe(
      'RemoteFeatureFlagController:stateChange',
      this.refreshEligibilityOnFeatureFlagChange.bind(this),
    );
    this.messenger.subscribe('RemoteFeatureFlagController:stateChange', () =>
      this.#onPerpsAccessFlagChange(),
    );

    // Also subscribed for the controller lifetime: the subscription profile
    // must learn the new trading address after every account switch, and the
    // preload-scoped account handler is torn down on disconnect, so it cannot
    // carry this.
    // A restored balance does not record which wallet it belongs to.
    this.#hasUnverifiedAccountBalances =
      this.state.accountState !== null ||
      Object.keys(this.state.perpsBalances).length > 0;
    this.#selectedTradingAddress = getSelectedEvmAccountFromMessenger(
      this.messenger,
    )?.address.toLowerCase();
    const updateSelectedTradingAccount = (
      switchedAccount: ReturnType<
        typeof getSelectedEvmAccountFromMessenger
      > | null,
    ): void => {
      this.#rewardsIntegrationService.resetRegisteredTradingAddresses();
      this.#setSelectedTradingAddress(
        switchedAccount === null
          ? null
          : switchedAccount?.address.toLowerCase(),
      );
      // Clearing alone only guarantees the *next preview* re-registers. An
      // order submitted straight after a switch, with no preview in between,
      // would otherwise be attributed to nothing, so the new address announces
      // itself here. Fire-and-forget: attribution plumbing must not block or
      // fail an account switch.
      if (this.#perpsAccessFlagEnabled) {
        // Never keep the previous wallet's access while the new one resolves.
        this.#applyInitialPerpsAccess();
        this.#refreshPerpsAccessInBackground();
      }
      if (switchedAccount) {
        this.#rewardsIntegrationService
          .registerTradingAddress(switchedAccount.address, {
            isTestnet: this.state.isTestnet,
          })
          .catch(() => {
            /* never blocks an account switch */
          });
      }
    };
    this.messenger.subscribe('AccountsController:selectedAccountChange', () => {
      updateSelectedTradingAccount(
        getSelectedEvmAccountFromMessenger(this.messenger),
      );
      this.#rebindStreams();
    });
    this.messenger.subscribe(
      'AccountTreeController:selectedAccountGroupChange',
      (groupId) => {
        updateSelectedTradingAccount(
          groupId === ''
            ? null
            : getSelectedEvmAccountFromMessenger(this.messenger),
        );
        this.#rebindStreams();
      },
    );

    this.providers = new Map();

    // Migrate old persisted data without accountAddress
    this.#migrateRequestsIfNeeded();

    // Migrate persisted state shapes/values written by older versions. Trade
    // configurations must move under their venue key before the multi-provider
    // migration can flip `activeProvider` (the venue key is derived from it).
    this.#migrateTradeConfigurationsIfNeeded();
    this.#migrateActiveProviderForMultiProviderIfNeeded();

    // Eagerly hydrate in-memory caches from disk so hooks see data on first render.
    // Must happen at construction time — before any React component mounts.
    this.#hydrateCacheFromDiskSync();
    this.#startPerpsAccess();
    this.#options.infrastructure.performance.onControllerConstructed?.(
      this.#options.infrastructure.performance.now(),
    );
  }

  // ============================================================================
  // Infrastructure Access Methods
  // These methods provide access to platform-specific infrastructure via dependency injection.
  // Infrastructure is required and must be provided at instantiation time.
  // ============================================================================

  /**
   * Log an error using injected infrastructure logger
   *
   * Device-side network failures (DNS resolution, offline devices, connection
   * resets/closes, request timeouts) and expected aborts are downgraded to
   * the debug logger instead of Sentry, but only for connection-error
   * reporting (`component: PerpsConnectionManager`): they reflect the user's
   * environment rather than a defect, and reporting them pollutes the
   * connection-error budget. Order, position and other reporting keeps every
   * failure, so an ambiguous submission outcome stays visible.
   *
   * @param error - The error that occurred.
   * @param options - The configuration options.
   */
  #logError(error: Error, options?: PerpsLoggerOptions): void {
    if (
      options?.tags?.component === PERPS_ERROR_COMPONENT.ConnectionManager &&
      (isDeviceNetworkError(error) || isAbortError(error))
    ) {
      const method = options?.context?.data?.method;
      this.#debugLog(
        '[Perps suppressed connection error]',
        typeof method === 'string' ? method : 'unknown',
        error.message,
      );
      return;
    }
    this.#options.infrastructure.logger.error(error, options);
  }

  /**
   * Log debug message using injected infrastructure debugLogger
   *
   * @param args - The function arguments.
   */
  #debugLog(
    ...args: (string | number | boolean | object | null | undefined)[]
  ): void {
    this.#options.infrastructure.debugLogger.log(...args);
  }

  /**
   * Resolve the provider ids that should participate in aggregated cache reads.
   *
   * Providers can still be registering when the first render happens, so we
   * also look at cache keys to recover disk-hydrated provider snapshots before
   * `init()` finishes populating `this.providers`.
   *
   * @param cacheKeys - Cache keys currently present in the relevant cache map.
   * @returns Provider ids that should be included in aggregated reads.
   */
  #getAggregatedCacheProviderIds(cacheKeys: string[]): string[] {
    const providerIds = new Set<string>();
    const currentNetwork = this.state.isTestnet ? 'testnet' : 'mainnet';

    for (const [providerId] of this.providers) {
      providerIds.add(providerId);
    }

    for (const key of cacheKeys) {
      const [providerId, network] = key.split(':');
      if (
        !providerId ||
        network !== currentNetwork ||
        providerId === 'aggregated'
      ) {
        continue;
      }

      if (
        providerId === 'hyperliquid' ||
        (providerId === 'lighter' &&
          this.#isLighterProviderEnabled() &&
          !this.#providersExcludedByAccess.has('lighter')) ||
        this.providers.has(providerId as PerpsProviderType)
      ) {
        providerIds.add(providerId);
      }
    }

    return Array.from(providerIds);
  }

  /**
   * Read cached market data for the currently active provider (or aggregated).
   * Returns null when no valid cache exists or when cache has expired.
   *
   * @param options - Optional settings.
   * @param options.skipTTL - When true, bypass the 5-minute TTL check.
   * Used during initial render so disk-hydrated structural data (with
   * placeholder prices) is returned regardless of age.
   * @returns The cached market data array, or null if no valid cache.
   */
  getCachedMarketDataForActiveProvider(options?: {
    skipTTL?: boolean;
  }): PerpsMarketData[] | null {
    const { activeProvider } = this.state;
    const cache = this.state.cachedMarketDataByProvider;

    if (activeProvider === 'aggregated') {
      const rows = this.#getCachedAggregateMarketRows(options);
      return rows ? clonePerpsMarketData(rows) : null;
    }

    // Single provider mode
    const key = buildProviderCacheKey(activeProvider, this.state.isTestnet);
    const entry = cache[key];
    if (!entry || entry.data.length === 0) {
      return null;
    }
    if (!this.#isMarketCacheEntryCurrent(activeProvider, entry, options)) {
      return null;
    }
    const listed = this.#filterListedVenues(
      clonePerpsMarketData(entry.data),
      (market) => market.symbol,
    );
    return listed.length > 0 ? listed : null;
  }

  #getCachedAggregateMarketRows(options?: {
    skipTTL?: boolean;
  }): PerpsMarketData[] | null {
    const { cachedMarketDataByProvider: cache, isTestnet } = this.state;
    const snapshotConfigured = this.#isGlobalSnapshotConfigured();
    const providerIds = new Set(
      this.#getAggregatedCacheProviderIds(Object.keys(cache)),
    );
    if (snapshotConfigured) {
      providerIds.add('hyperliquid');
      // Before initialization Lighter may still register; afterwards require
      // its slice only when it did, as snapshot reads only include it then.
      if (
        this.isInitialized
          ? this.providers.has('lighter')
          : this.#isLighterProviderEnabled()
      ) {
        providerIds.add('lighter');
      }
    }
    if (
      !this.#isProviderPermittedByAccess(
        'lighter',
        typeof this.providers.get('lighter')?.setAccess === 'function',
      )
    ) {
      providerIds.delete('lighter');
    }
    if (this.isInitialized) {
      // A disk-hydrated slice of a venue that did not register this session
      // is never refreshed, so it must not decide the aggregate's freshness.
      for (const providerId of providerIds) {
        if (!this.providers.has(providerId as PerpsProviderType)) {
          providerIds.delete(providerId);
        }
      }
    }
    const assembled: PerpsMarketData[] = [];
    for (const providerId of providerIds) {
      const entry = cache[buildProviderCacheKey(providerId, isTestnet)];
      if (
        entry?.data.length &&
        this.#isMarketCacheEntryCurrent(providerId, entry, options)
      ) {
        assembled.push(...entry.data);
      } else if (snapshotConfigured || entry?.sourceExpiresAt !== undefined) {
        // Clients treat a nonempty aggregate preload as fresh for every venue.
        return null;
      }
    }
    const listed = this.#filterListedVenues(
      assembled,
      (market) => market.symbol,
    );
    return listed.length > 0 ? listed : null;
  }

  #isMarketCacheEntryCurrent(
    providerId: string,
    entry: PerpsControllerState['cachedMarketDataByProvider'][string],
    options?: { skipTTL?: boolean },
  ): boolean {
    if (entry.sourceExpiresAt !== undefined) {
      const expectedDexes = this.#getStaticSnapshotDexes();
      return (
        providerId === 'hyperliquid' &&
        Date.now() < entry.sourceExpiresAt &&
        entry.hip3ConfigVersion === this.state.hip3ConfigVersion &&
        expectedDexes !== undefined &&
        Array.isArray(entry.dexes) &&
        entry.dexes.length === expectedDexes.length &&
        entry.dexes.every((dex, index) => dex === expectedDexes[index])
      );
    }
    return (
      options?.skipTTL === true ||
      Date.now() - entry.timestamp <= PerpsController.#preloadGuardMs * 10
    );
  }

  /**
   * Read cached user data for the currently active provider (or aggregated).
   * Returns null when no valid cache exists, cache has expired, or address
   * does not match the currently selected EVM account.
   *
   * @param options - Optional settings.
   * @param options.skipTTL - When true, bypass the 60s staleness check.
   * Used during initial render so disk-hydrated user data (positions/orders)
   * is returned regardless of age, avoiding a skeleton flash.
   * @returns The cached user data, or null if no valid cache.
   */
  getCachedUserDataForActiveProvider(options?: { skipTTL?: boolean }): {
    positions: Position[];
    orders: Order[];
    accountState: AccountState | null;
  } | null {
    const { activeProvider } = this.state;
    const cache = this.state.cachedUserDataByProvider;
    const staleCutoff = PerpsController.#preloadGuardMs * 2; // 60s

    // Get current user address for validation
    let currentAddress: string | null = null;
    try {
      const evmAccount = getSelectedEvmAccountFromMessenger(this.messenger);
      currentAddress = evmAccount?.address ?? null;
    } catch {
      // Account identity is required before account-scoped data can be trusted.
    }

    if (!currentAddress) {
      return null;
    }
    const selectedAddress = currentAddress;

    const skipTTL = options?.skipTTL ?? false;

    const isValidEntry = (
      providerId: string,
      entry:
        | PerpsControllerState['cachedUserDataByProvider'][string]
        | undefined,
    ): entry is PerpsControllerState['cachedUserDataByProvider'][string] => {
      if (!entry) {
        return false;
      }
      if (!skipTTL && Date.now() - entry.timestamp >= staleCutoff) {
        return false;
      }
      if (
        !this.#isUserCacheIdentityCurrent(providerId, entry, selectedAddress)
      ) {
        return false;
      }
      return true;
    };

    if (activeProvider === 'aggregated') {
      // Assemble from all registered provider entries
      const allPositions: Position[] = [];
      const allOrders: Order[] = [];
      const accountEntries: PerpsProviderAccountStateEntry[] = [];
      let hasValidEntry = false;

      for (const providerId of this.#getAggregatedCacheProviderIds(
        Object.keys(cache),
      ).filter(isPerpsProviderType)) {
        const providerNetworkKey = buildProviderCacheKey(
          providerId,
          this.state.isTestnet,
        );
        const entry = cache[providerNetworkKey];
        if (!isValidEntry(providerId, entry)) {
          accountEntries.push({ status: 'unavailable', providerId });
          continue;
        }
        hasValidEntry = true;
        allPositions.push(...entry.positions);
        allOrders.push(...entry.orders);
        accountEntries.push(
          entry.accountState
            ? {
                status: 'available',
                providerId,
                state: { ...entry.accountState, providerId },
              }
            : { status: 'unavailable', providerId },
        );
      }

      if (!hasValidEntry) {
        return null;
      }

      // Match live reads: combine venue snapshots, but preserve venue-local
      // detail and the direct shape when only one venue participates.
      const [onlyEntry] = accountEntries;
      const accountState =
        accountEntries.length === 1 && onlyEntry.status === 'available'
          ? onlyEntry.state
          : buildAggregatedAccountState({ entries: accountEntries });
      return {
        positions: allPositions,
        orders: allOrders,
        accountState,
      };
    }

    // Single provider mode
    const providerNetworkKey = buildProviderCacheKey(
      activeProvider,
      this.state.isTestnet,
    );
    const entry = cache[providerNetworkKey];
    if (!entry || !isValidEntry(activeProvider, entry)) {
      return null;
    }

    return {
      positions: entry.positions,
      orders: entry.orders,
      accountState: entry.accountState,
    };
  }

  #isUserCacheIdentityCurrent(
    providerId: string,
    entry: PerpsControllerState['cachedUserDataByProvider'][string],
    address: string,
  ): boolean {
    if (entry.address.toLowerCase() !== address.toLowerCase()) {
      return false;
    }
    if (providerId !== 'hyperliquid') {
      return true;
    }

    const expectedDexes = this.#getConfiguredHyperLiquidDexes();
    return (
      entry.hip3ConfigVersion === this.state.hip3ConfigVersion &&
      expectedDexes !== undefined &&
      Array.isArray(entry.dexes) &&
      entry.dexes.length === expectedDexes.length &&
      entry.dexes.every((dex, index) => dex === expectedDexes[index])
    );
  }

  /**
   * Fetch, validate, and atomically cache a complete user-data snapshot.
   * This remains callable after mount so consumers can seed their live channel
   * from one coherent positions/orders/account result.
   *
   * @returns The accepted user-data snapshot.
   */
  async getUserDataSnapshot(): Promise<PerpsUserDataSnapshot> {
    const evmAccount = getSelectedEvmAccountFromMessenger(this.messenger);
    if (!evmAccount?.address) {
      throw new Error('Cannot fetch user data snapshot without an EVM account');
    }
    if (this.state.activeProvider !== 'hyperliquid') {
      throw new Error('User data snapshots require Hyperliquid provider mode');
    }

    const capturedActiveProvider = this.activeProviderInstance;
    const standaloneProvider = capturedActiveProvider
      ? null
      : this.#getOrCreateStandaloneProvider();
    const provider = capturedActiveProvider ?? standaloneProvider;
    if (!provider) {
      throw new Error('Cannot create standalone Hyperliquid provider');
    }
    const { address } = evmAccount;
    const { isTestnet, hip3ConfigVersion } = this.state;
    const lifecycleGeneration = this.#lifecycleGeneration;
    const network = isTestnet ? 'testnet' : 'mainnet';
    const expectedDexes = this.#getConfiguredHyperLiquidDexes();
    if (!expectedDexes) {
      throw new Error('User data snapshot DEX identity is not static');
    }
    const isCurrent = (): boolean => {
      let currentAddress: string | undefined;
      try {
        currentAddress = getSelectedEvmAccountFromMessenger(
          this.messenger,
        )?.address;
      } catch {
        return false;
      }

      return (
        this.#lifecycleGeneration === lifecycleGeneration &&
        this.state.activeProvider === 'hyperliquid' &&
        this.activeProviderInstance === capturedActiveProvider &&
        this.state.isTestnet === isTestnet &&
        this.state.hip3ConfigVersion === hip3ConfigVersion &&
        currentAddress?.toLowerCase() === address.toLowerCase()
      );
    };

    const context: UserSnapshotContext = {
      provider,
      standaloneProvider,
      address,
      isTestnet,
      hip3ConfigVersion,
      expectedDexes,
      isCurrent,
    };
    const requestKey = [
      'hyperliquid',
      network,
      address.toLowerCase(),
      hip3ConfigVersion,
      ...expectedDexes,
    ].join('|');
    const existingRequest = this.#userSnapshotRequests.get(requestKey);
    if (existingRequest?.provider === provider) {
      return existingRequest.promise;
    }

    const request = this.#fetchAndCacheUserDataSnapshot(context);
    this.#userSnapshotRequests.set(requestKey, { provider, promise: request });
    try {
      return await request;
    } finally {
      if (this.#userSnapshotRequests.get(requestKey)?.promise === request) {
        this.#userSnapshotRequests.delete(requestKey);
      }
    }
  }

  async #fetchAndCacheUserDataSnapshot(
    context: UserSnapshotContext,
  ): Promise<PerpsUserDataSnapshot> {
    const {
      provider,
      standaloneProvider,
      address,
      isTestnet,
      hip3ConfigVersion,
      expectedDexes,
      isCurrent,
    } = context;
    if (!isCurrent()) {
      throw new Error('User data snapshot context changed');
    }
    if (!provider.getUserDataSnapshot) {
      throw new Error('Provider has no atomic snapshot API');
    }
    const identity = {
      provider: 'hyperliquid' as const,
      network: isTestnet ? ('testnet' as const) : ('mainnet' as const),
      hip3ConfigVersion,
      dexes: expectedDexes,
    };
    const snapshotRequest = provider.getUserDataSnapshot({
      userAddress: address,
      identity,
    });
    const snapshot = standaloneProvider
      ? await this.#trackStandaloneProviderOperation(
          standaloneProvider,
          snapshotRequest,
        )
      : await snapshotRequest;

    if (!isCurrent()) {
      throw new Error('User data snapshot context changed');
    }

    const snapshotIdentity = snapshot.identity;
    const hasCompleteBundle =
      Array.isArray(snapshot.positions) &&
      Array.isArray(snapshot.orders) &&
      snapshot.accountState !== null &&
      typeof snapshot.accountState === 'object';
    const hasExactIdentity =
      snapshotIdentity.provider === identity.provider &&
      snapshotIdentity.network === identity.network &&
      snapshotIdentity.hip3ConfigVersion === identity.hip3ConfigVersion &&
      snapshotIdentity.address.toLowerCase() === address.toLowerCase() &&
      snapshotIdentity.dexes.length === expectedDexes.length &&
      snapshotIdentity.dexes.every(
        (dex, index) => dex === expectedDexes[index],
      );
    if (!hasCompleteBundle || !hasExactIdentity) {
      throw new Error('User data snapshot is incomplete or mismatched');
    }

    if (!isCurrent()) {
      throw new Error('User data snapshot context changed');
    }

    const cachedSnapshot = cloneUserDataSnapshot(snapshot);
    const result = cloneUserDataSnapshot(snapshot);
    const timestamp = Date.now();
    const providerNetworkKey = buildProviderCacheKey('hyperliquid', isTestnet);
    this.update((state) => {
      state.cachedUserDataByProvider[providerNetworkKey] = {
        positions: cachedSnapshot.positions,
        orders: cachedSnapshot.orders,
        accountState: cachedSnapshot.accountState,
        timestamp,
        address,
        hip3ConfigVersion,
        dexes: expectedDexes,
      };
    });
    this.#persistUserCacheToDisk();
    this.#debugLog('PerpsController: user cache snapshot written', {
      writtenKey: providerNetworkKey,
      availableKeys: Object.keys(this.state.cachedUserDataByProvider).sort(),
      positionCount: cachedSnapshot.positions.length,
      orderCount: cachedSnapshot.orders.length,
    });

    return result;
  }

  /**
   * Returns a cached standalone HyperLiquidProvider for pre-initialization
   * discovery queries. Creates a new instance on first call or when the
   * isTestnet / hip3ConfigVersion has changed since the last creation.
   *
   * @returns A HyperLiquidProvider suitable for standalone REST calls.
   */
  #getOrCreateStandaloneProvider(): HyperLiquidProvider {
    const currentIsTestnet = this.state.isTestnet;
    const currentHip3Version = this.state.hip3ConfigVersion ?? 0;

    if (
      this.#standaloneProvider &&
      this.#standaloneProviderIsTestnet === currentIsTestnet &&
      this.#standaloneProviderHip3Version === currentHip3Version
    ) {
      return this.#standaloneProvider;
    }

    // Stale or missing — retire the old provider after active operations finish.
    if (this.#standaloneProvider) {
      const old = this.#standaloneProvider;
      this.#standaloneProvider = null;
      this.#standaloneProviderIsTestnet = null;
      this.#standaloneProviderHip3Version = null;
      this.#retireStandaloneProvider(old).catch(() => {
        /* best-effort */
      });
    }

    this.#standaloneProvider = new HyperLiquidProvider({
      isTestnet: currentIsTestnet,
      hip3Enabled: this.#hip3Enabled,
      allowlistMarkets: this.#hip3AllowlistMarkets,
      blocklistMarkets: this.#hip3BlocklistMarkets,
      priceDeviationLimit: this.#priceDeviationLimit,
      platformDependencies: this.#options.infrastructure,
      messenger: this.messenger,
      builderAddressTestnet:
        this.#options.clientConfig?.providerCredentials?.hyperliquid
          ?.builderAddressTestnet,
      builderAddressMainnet:
        this.#options.clientConfig?.providerCredentials?.hyperliquid
          ?.builderAddressMainnet,
      subscriptionBuilderAddressTestnet:
        this.#options.clientConfig?.providerCredentials?.hyperliquid
          ?.subscriptionBuilderAddressTestnet,
      subscriptionBuilderAddressMainnet:
        this.#options.clientConfig?.providerCredentials?.hyperliquid
          ?.subscriptionBuilderAddressMainnet,
      onChaseOrderMaxDistanceReached: this.#publishChaseOrderMaxDistanceReached,
      onWaitingChaseSettled: this.#onWaitingChaseSettled,
    });
    this.#standaloneProviderIsTestnet = currentIsTestnet;
    this.#standaloneProviderHip3Version = currentHip3Version;

    return this.#standaloneProvider;
  }

  #trackStandaloneProviderOperation<Result>(
    provider: PerpsProvider,
    operation: Promise<Result>,
  ): Promise<Result> {
    const operations =
      this.#standaloneProviderOperations.get(provider) ?? new Set();
    this.#standaloneProviderOperations.set(provider, operations);

    const trackedOperation = operation.finally(() => {
      operations.delete(trackedOperation);
      if (operations.size === 0) {
        this.#standaloneProviderOperations.delete(provider);
      }
    });
    operations.add(trackedOperation);

    return trackedOperation;
  }

  async #retireStandaloneProvider(
    provider: HyperLiquidProvider,
  ): Promise<void> {
    const operations = this.#standaloneProviderOperations.get(provider);
    if (operations?.size) {
      await Promise.allSettled([...operations]);
    }
    try {
      await provider.disconnect();
    } catch {
      /* best-effort */
    } finally {
      this.#standaloneProviderOperations.delete(provider);
    }
  }

  /**
   * Disconnect and discard the cached standalone provider (if any).
   * Best-effort — errors are silently caught.
   */
  async #cleanupStandaloneProvider(): Promise<void> {
    const provider = this.#standaloneProvider;
    if (!provider) {
      return;
    }
    this.#standaloneProvider = null;
    this.#standaloneProviderIsTestnet = null;
    this.#standaloneProviderHip3Version = null;
    await this.#retireStandaloneProvider(provider);
  }

  /**
   * Test-observable accessor for whether a standalone provider is cached.
   *
   * @returns True if a standalone provider instance exists.
   */
  protected hasStandaloneProvider(): boolean {
    return this.#standaloneProvider !== null;
  }

  /**
   * Get metrics instance from platform dependencies
   *
   * @returns The platform metrics instance.
   */
  #getMetrics(): PerpsPlatformDependencies['metrics'] {
    return this.#options.infrastructure.metrics;
  }

  // ============================================================================
  // Messenger-based Controller Access
  // These methods use the messenger pattern for inter-controller communication
  // ============================================================================

  /**
   * Find network client ID for a given chain via messenger
   *
   * @param chainId - The chain identifier.
   * @returns The resulting string value.
   */
  #findNetworkClientIdForChain(chainId: string): string | undefined {
    return this.messenger.call(
      'NetworkController:findNetworkClientIdByChainId',
      chainId as `0x${string}`,
    );
  }

  /**
   * Submit a transaction via messenger (shows confirmation screen)
   *
   * @param txParams - The transaction parameters.
   * @param txParams.from - The sender address.
   * @param txParams.to - The recipient address.
   * @param txParams.value - The transaction value.
   * @param txParams.data - The transaction data payload.
   * @param txParams.gas - The gas limit.
   * @param options - The configuration options.
   * @param options.networkClientId - The network client identifier.
   * @param options.origin - The transaction origin.
   * @param options.type - The transaction type.
   * @param options.skipInitialGasEstimate - Whether to skip initial gas estimation.
   * @returns The transaction result containing a hash promise and transaction metadata.
   */
  async #submitTransaction(
    txParams: PerpsTransactionParams,
    options: PerpsAddTransactionOptions,
  ): Promise<{
    result: Promise<string>;
    transactionMeta: { id: string; hash?: string };
  }> {
    // Cast needed: PerpsController uses loose string types for txParams/options
    // while TransactionController uses strict branded types (TransactionParams, AddTransactionOptions)
    return this.messenger.call(
      'TransactionController:addTransaction',
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      txParams,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      { ...(options as any), isInternal: true },
    );
  }

  /**
   * Clean up old withdrawal/deposit requests that don't have accountAddress
   * These are from before the accountAddress field was added and can't be displayed
   * in the UI (which filters by account), so we discard them.
   * Also drop persisted failed withdrawals — failures are surfaced via lastWithdrawResult only.
   */
  #migrateRequestsIfNeeded(): void {
    this.update((state) => {
      // Remove withdrawal requests without accountAddress - they can't be attributed to any account
      state.withdrawalRequests = state.withdrawalRequests.filter(
        (req) => Boolean(req.accountAddress) && req.status !== 'failed',
      );

      // Remove deposit requests without accountAddress - they can't be attributed to any account
      state.depositRequests = state.depositRequests.filter((req) =>
        Boolean(req.accountAddress),
      );
    });
  }

  /**
   * Re-key persisted trade configurations from `{ network: { symbol: config } }`
   * to `{ network: { provider: { symbol: config } } }`.
   *
   * Entries saved by older versions were written under whichever venue was
   * active, so they move under that venue's key: `activeProvider` when it is a
   * direct venue, else `defaultProvider`. Idempotent: the legacy shape is
   * detected by a config field (`leverage`, `orderBookGrouping`, `marginMode`,
   * `pendingConfig`) sitting directly under a symbol key.
   */
  #migrateTradeConfigurationsIfNeeded(): void {
    const configFieldNames: (keyof PerpsTradeConfiguration)[] = [
      'leverage',
      'orderBookGrouping',
      'marginMode',
      'pendingConfig',
    ];
    const { activeProvider, defaultProvider } = this.state;
    // Both ids come from persisted state, so the destination is validated
    // against the closed set of venues: an unexpected value (including
    // `__proto__`) must never become a record key.
    let destinationProvider: PerpsProviderType = 'hyperliquid';
    if (isPerpsProviderType(activeProvider)) {
      destinationProvider = activeProvider;
    } else if (isPerpsProviderType(defaultProvider)) {
      destinationProvider = defaultProvider;
    }

    this.update((state) => {
      for (const network of ['testnet', 'mainnet'] as const) {
        const entries = state.tradeConfigurations?.[network];
        if (!entries) {
          continue;
        }
        const isLegacyShape = Object.values(entries).some(
          (symbolEntry) =>
            symbolEntry !== null &&
            typeof symbolEntry === 'object' &&
            configFieldNames.some(
              (field) => field in (symbolEntry as PerpsTradeConfiguration),
            ),
        );
        if (!isLegacyShape) {
          continue;
        }
        state.tradeConfigurations[network] = {
          [destinationProvider]: entries,
        };
        this.#debugLog(
          'PerpsController: Migrated trade configurations to provider-keyed shape',
          { network, provider: destinationProvider },
        );
      }
    });
  }

  /**
   * Whether the multi-provider (aggregated) mode flag is on.
   *
   * Version-gated like `perpsLighterProviderEnabled`: enabled only when the
   * flag is on and the app version meets its minimum.
   *
   * @returns Whether the flag is enabled for the current app version, or
   * undefined when flags or version validation are not available yet.
   */
  #getMultiProviderModeEnabled(): boolean | undefined {
    try {
      const remoteState = this.messenger.call(
        'RemoteFeatureFlagController:getState',
      );
      const remoteFlag =
        remoteState.remoteFeatureFlags?.perpsMultiProviderModeEnabled;

      if (isVersionGatedFeatureFlag(remoteFlag)) {
        // An explicit kill switch does not require version validation. Missing
        // flags/validation, on the other hand, must not undo a persisted mode.
        if (!remoteFlag.enabled) {
          return false;
        }
        return this.#options.infrastructure.featureFlags.validateVersionGated(
          remoteFlag,
        );
      }

      return undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Migrate a persisted direct `activeProvider` to aggregated mode.
   *
   * When the multi-provider flag is on and the persisted mode is a direct
   * venue, the venue becomes the persisted `defaultProvider` only on the first
   * migration and unless the user explicitly saved one. The mode becomes
   * `aggregated`, so both venues' positions and balances are read at the same
   * time and each order goes to the venue the user picks. Idempotent;
   * runs at construction (flags may not be loaded yet, in which case it also
   * runs from `#performInitialization` before the active provider is assigned).
   * An explicitly disabled flag restores direct mode using the saved default,
   * without recording an explicit user selection or erasing the preference.
   */
  #migrateActiveProviderForMultiProviderIfNeeded(): void {
    const enabled = this.#getMultiProviderModeEnabled();
    if (this.state.activeProvider === 'aggregated') {
      this.update((state) => {
        // Existing aggregated snapshots already have an established default,
        // even if they predate this marker or the flag is not loaded yet.
        state.hasMigratedToMultiProvider = true;
        if (enabled === false) {
          state.activeProvider = isPerpsProviderType(state.defaultProvider)
            ? state.defaultProvider
            : 'hyperliquid';
          state.effectiveProvider = null;
          state.accountState = null;
          // The direct stream covers one venue only: entries persisted by the
          // aggregated session must not keep looking live.
          state.perpsBalances = {};
          state.exchangeAccountStatuses = {};
        }
      });
      return;
    }
    if (enabled !== true) {
      return;
    }
    // An explicit selection is a user choice, not unmigrated legacy state, so
    // ordinary initialization must not reinterpret it.
    if (this.state.hasExplicitProviderSelection) {
      return;
    }
    const { activeProvider } = this.state;
    if (!isPerpsProviderType(activeProvider)) {
      return;
    }

    this.update((state) => {
      if (
        !state.hasExplicitDefaultProviderSelection &&
        !state.hasMigratedToMultiProvider
      ) {
        state.defaultProvider = activeProvider;
      }
      state.hasMigratedToMultiProvider = true;
      state.activeProvider = 'aggregated';
    });

    this.#debugLog(
      'PerpsController: Migrated direct provider to aggregated mode',
      {
        previousProvider: activeProvider,
        defaultProvider: this.state.defaultProvider,
      },
    );
  }

  /**
   * Apply the multi-provider kill switch to an already connected session.
   * In-flight lifecycle operations reconcile the flag during initialization;
   * otherwise claim the same lifecycle lock used by provider/network switches.
   */
  #refreshMultiProviderModeOnFeatureFlagChange(): void {
    if (
      this.state.activeProvider !== 'aggregated' ||
      this.#getMultiProviderModeEnabled() !== false ||
      this.isCurrentlyReinitializing() ||
      this.#disconnectOperationPromise ||
      this.state.initializationState === InitializationState.Initializing
    ) {
      return;
    }

    if (!this.isInitialized) {
      this.#migrateActiveProviderForMultiProviderIfNeeded();
      return;
    }

    const completeReinitialization = this.#beginReinitialization();
    this.#migrateActiveProviderForMultiProviderIfNeeded();
    this.isInitialized = false;
    this.#initializationPromise = null;
    this.#initWithoutDisconnectWait(true)
      .catch((error: unknown) => {
        this.#logError(
          ensureError(error, 'PerpsController.multiProviderRollback'),
          this.#getErrorContext('multiProviderRollback'),
        );
      })
      .finally(completeReinitialization);
  }

  protected setBlockedRegionList(
    list: string[],
    source: 'remote' | 'fallback',
  ): void {
    this.#featureFlagConfigurationService.setBlockedRegions({
      list,
      source,
      context: this.#createServiceContext('setBlockedRegionList', {
        getBlockedRegionList: () => this.blockedRegionList,
        setBlockedRegionList: (
          newList: string[],
          newSource: 'remote' | 'fallback',
        ) => {
          this.blockedRegionList = { list: newList, source: newSource };
          this.#blockedRegionListVersion += 1;
        },
        refreshEligibility: () => this.refreshEligibility(),
      }),
    });
  }

  /**
   * Respond to RemoteFeatureFlagController state changes
   * Refreshes user eligibility based on geo-blocked regions defined in remote feature flag.
   * Uses fallback configuration when remote feature flag is undefined.
   * Note: Initial eligibility is set in the constructor if fallback regions are provided.
   *
   * @param remoteFeatureFlagControllerState - State from RemoteFeatureFlagController.
   */
  protected refreshEligibilityOnFeatureFlagChange(
    remoteFeatureFlagControllerState: PerpsRemoteFeatureFlagState,
  ): void {
    this.#featureFlagConfigurationService.refreshEligibility({
      remoteFeatureFlagControllerState,
      context: this.#createServiceContext(
        'refreshEligibilityOnFeatureFlagChange',
        {
          getBlockedRegionList: () => this.blockedRegionList,
          setBlockedRegionList: (
            list: string[],
            source: 'remote' | 'fallback',
          ) => {
            this.blockedRegionList = { list, source };
            this.#blockedRegionListVersion += 1;
          },
          refreshEligibility: () => this.refreshEligibility(),
          getHip3Config: () => ({
            enabled: this.#hip3Enabled,
            allowlistMarkets: this.#hip3AllowlistMarkets,
            blocklistMarkets: this.#hip3BlocklistMarkets,
            source: this.#hip3ConfigSource,
          }),
          setHip3Config: (config) => {
            if (config.enabled !== undefined) {
              this.#hip3Enabled = config.enabled;
            }
            if (config.allowlistMarkets !== undefined) {
              this.#hip3AllowlistMarkets = [...config.allowlistMarkets];
            }
            if (config.blocklistMarkets !== undefined) {
              this.#hip3BlocklistMarkets = [...config.blocklistMarkets];
            }
            if (config.source !== undefined) {
              this.#hip3ConfigSource = config.source;
            }
          },
          incrementHip3ConfigVersion: () => {
            const newVersion = (this.state.hip3ConfigVersion || 0) + 1;
            this.update((state) => {
              state.hip3ConfigVersion = newVersion;
            });
            return newVersion;
          },
        },
      ),
    });
    this.#refreshMultiProviderModeOnFeatureFlagChange();
  }

  /**
   * Execute an operation while temporarily pausing specified stream channels
   * to prevent WebSocket updates from triggering UI re-renders during operations.
   *
   * WebSocket connections remain alive but updates are not emitted to subscribers.
   * This prevents race conditions where UI re-renders fetch stale data during operations.
   *
   * @param operation - The async operation to execute
   * @param channels - Array of stream channel names to pause
   * @returns The result of the operation
   * @example
   * ```typescript
   * // Cancel orders without stream interference
   * await this.#withStreamPause(
   *   async () => this.provider.cancelOrders({ cancelAll: true }),
   *   ['orders']
   * );
   *
   * // Close positions and pause multiple streams
   * await this.#withStreamPause(
   *   async () => this.provider.closePositions(positions),
   *   ['positions', 'account', 'orders']
   * );
   * ```
   */
  async #withStreamPause<TResult>(
    operation: () => Promise<TResult>,
    channels: string[],
  ): Promise<TResult> {
    const pausedChannels: string[] = [];
    const { streamManager } = this.#options.infrastructure;
    const releases = channels.map((channel) => this.#streams.pause(channel));

    // Pause emission on specified channels (WebSocket stays connected)
    // Track which channels successfully paused to ensure proper cleanup
    for (const channel of channels) {
      try {
        streamManager.pauseChannel(channel);
        pausedChannels.push(channel);
      } catch (error) {
        // Log error to Sentry but continue pausing remaining channels
        this.#logError(
          ensureError(error, 'PerpsController.withStreamPause'),
          this.#getErrorContext(
            'withStreamPause',
            {
              operation: 'pause',
              channel: String(channel),
              pausedChannels: pausedChannels.join(','),
            },
            CONNECTION_ERROR_TAGS,
          ),
        );
      }
    }

    try {
      // Execute operation without stream interference
      return await operation();
    } finally {
      for (const release of releases) {
        release();
      }
      // Resume only channels that were successfully paused
      for (const channel of pausedChannels) {
        try {
          streamManager.resumeChannel(channel);
        } catch (error) {
          // Log error to Sentry but continue resuming remaining channels
          this.#logError(
            ensureError(error, 'PerpsController.withStreamPause'),
            this.#getErrorContext(
              'withStreamPause',
              {
                operation: 'resume',
                channel: String(channel),
                pausedChannels: pausedChannels.join(','),
              },
              CONNECTION_ERROR_TAGS,
            ),
          );
        }
      }
    }
  }

  /**
   * Initialize the PerpsController providers
   * Must be called before using any other methods
   * Prevents double initialization with promise caching
   *
   * @returns A promise that resolves when the operation completes.
   */
  async init(): Promise<void> {
    while (true) {
      const pendingDisconnect = this.#disconnectOperationPromise;
      if (pendingDisconnect) {
        await pendingDisconnect;
        continue;
      }

      const pendingReinitialization = this.#reinitializationOperationPromise;
      if (pendingReinitialization) {
        await pendingReinitialization;
        continue;
      }

      return this.#initWithoutDisconnectWait(
        this.#hasPendingSubscriptionRecovery,
      );
    }
  }

  /**
   * Initialize without waiting for disconnect. Reinitialization operations use
   * this after they have claimed the controller lifecycle.
   *
   * @param preserveSubscriptions - Keep Core registrations during rollback or recovery.
   * @returns A promise that resolves when initialization finishes.
   */
  async #initWithoutDisconnectWait(
    preserveSubscriptions = false,
  ): Promise<void> {
    if (!this.#handlersRegistered) {
      this.messenger.registerMethodActionHandlers(
        this,
        MESSENGER_EXPOSED_METHODS,
      );
      this.#handlersRegistered = true;
    }

    if (this.isInitialized) {
      return undefined;
    }

    if (this.#initializationPromise) {
      return this.#initializationPromise;
    }

    const initialization = this.#performInitialization(preserveSubscriptions);
    this.#initializationPromise = initialization;
    // Rebuild for access only once callers awaiting this init have resumed.
    initialization
      .then(() => queueMicrotask(() => this.#syncProvidersWithAccess()))
      .catch(() => undefined);
    this.#initializationStartWaiters.forEach((notifyStarted) =>
      notifyStarted(),
    );
    return this.#initializationPromise;
  }

  /**
   * Resolve once a new initialization starts, or after the timeout.
   *
   * @param timeoutMs - Longest time to wait for init() to be called.
   * @returns A promise that resolves when init starts or the timeout elapses.
   */
  async #waitForInitializationStart(timeoutMs: number): Promise<void> {
    let notifyStarted = (): void => undefined;
    const started = new Promise<void>((resolve) => {
      notifyStarted = resolve;
    });
    this.#initializationStartWaiters.add(notifyStarted);
    const timeout = setTimeout(notifyStarted, timeoutMs);
    try {
      await started;
    } finally {
      clearTimeout(timeout);
      this.#initializationStartWaiters.delete(notifyStarted);
    }
  }

  /**
   * Track a network or provider reinitialization so disconnect can serialize
   * behind the whole operation, including work before and after init().
   *
   * @returns A callback that releases the lifecycle operation.
   */
  #beginReinitialization(): () => void {
    this.#isReinitializing = true;
    let resolveOperation = (): void => undefined;
    const operation = new Promise<void>((resolve) => {
      resolveOperation = resolve;
    });
    this.#reinitializationOperationPromise = operation;

    return (): void => {
      this.#isReinitializing = false;
      // Streams wait for the provider until the whole operation ends.
      this.#rebindStreams();
      resolveOperation();
      if (this.#reinitializationOperationPromise === operation) {
        this.#reinitializationOperationPromise = null;
      }
      // Access may have changed the provider set while this one held the lock.
      this.#syncProvidersWithAccess();
    };
  }

  /**
   * Actual initialization implementation with retry logic.
   *
   * @param preserveSubscriptions - Keep Core registrations for automatic rollback.
   */
  async #performInitialization(preserveSubscriptions: boolean): Promise<void> {
    const maxAttempts = 3;
    const baseDelay = 1000;

    this.#detachProviderSubscriptions(!preserveSubscriptions);

    // All provider instances are replaced here, including during access
    // rebuilds. Restored balances likewise have no verified wallet owner.
    this.#clearSelectedWalletSnapshot();
    this.update((state) => {
      state.initializationState = InitializationState.Initializing;
      // The previous route is no longer authoritative during reconnection.
      // Implicit configurations use the selected destination until assignment.
      state.effectiveProvider = null;
      state.initializationError = null;
      state.initializationAttempts = 0;
    });

    this.#debugLog('PerpsController: Initializing providers', {
      currentNetwork: this.state.isTestnet ? 'testnet' : 'mainnet',
      existingProviders: Array.from(this.providers.keys()),
      timestamp: new Date().toISOString(),
    });

    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        this.update((state) => {
          state.initializationAttempts = attempt;
        });

        // Disconnect existing providers to close WebSocket connections
        const existingProviders = Array.from(this.providers.values());
        if (existingProviders.length > 0) {
          this.#debugLog('PerpsController: Disconnecting existing providers', {
            count: existingProviders.length,
            timestamp: new Date().toISOString(),
          });
          await Promise.all(
            existingProviders.map((provider) => provider.disconnect()),
          );
        }
        this.providers.clear();
        // Retire in the background so slow standalone reads don't block init.
        this.#cleanupStandaloneProvider().catch(() => {
          /* best-effort */
        });

        await this.#awaitPerpsAccessForInitialization();
        this.#createProviders();

        // Await the Lighter dynamic import (if started) so Lighter is in the
        // providers map before we assign the active provider. Runs concurrently
        // with the WebSocket readiness delay for zero additional latency.
        await Promise.all([
          wait(PERPS_CONSTANTS.ReconnectionCleanupDelayMs),
          this.#lighterRegistrationPromise,
        ]);
        this.#lighterRegistrationPromise = null;

        // Flags may have arrived after construction; re-run the idempotent
        // migration so the aggregated wrapper (when the flag is on) is built
        // from the migrated state. The migration skips an explicit provider
        // selection, so a direct switch survives this initialization.
        this.#migrateActiveProviderForMultiProviderIfNeeded();

        this.#assignActiveProvider();

        // Drop state for venues the rebuilt registry no longer includes
        // (for example an access change removed Lighter): the seed below
        // only covers registered venues, and without a stream subscriber
        // nothing else prunes them, so they would otherwise outlive their
        // venue's registration. Runs before initialized state is exposed,
        // so clients never see entries for unregistered venues.
        const staleVenueIds = [
          ...new Set([
            ...Object.keys(this.state.perpsBalances),
            ...Object.keys(this.state.exchangeAccountStatuses),
          ]),
        ].filter(
          (venueId): venueId is PerpsProviderType =>
            isPerpsProviderType(venueId) && !this.providers.has(venueId),
        );
        if (staleVenueIds.length > 0) {
          this.update((state) => {
            for (const venueId of staleVenueIds) {
              delete state.perpsBalances[venueId];
              delete state.exchangeAccountStatuses[venueId];
            }
          });
        }

        this.isInitialized = true;
        this.update((state) => {
          state.initializationState = InitializationState.Initialized;
          state.initializationError = null;
        });
        this.#handAccessToProviders();

        this.#scheduleVenueSnapshotRefresh();

        this.#debugLog('PerpsController: Providers initialized successfully', {
          providerCount: this.providers.size,
          activeProvider: this.state.activeProvider,
          timestamp: new Date().toISOString(),
          attempts: attempt,
        });

        // Hydrate watchlist from AUS (non-blocking — transient failures are
        // caught inside and must not prevent init from completing).
        // Chaining onto #ausQueue makes the read wait for earlier toggles'
        // writes, and makes later toggles wait for hydration before running
        // their own GET-merge-PUT. Toggles are recorded from the moment the
        // hydration is queued, so one made while it waits is replayed too.
        const editsDuringHydration: WatchlistEdit[] = [];
        this.#watchlistEditsDuringHydration.add(editsDuringHydration);
        this.#ausQueue = this.#ausQueue
          .then(() => this.#syncWatchlistFromRemote(editsDuringHydration))
          .catch(() => {
            // Errors are already logged inside #syncWatchlistFromRemote.
          })
          .finally(() => {
            this.#watchlistEditsDuringHydration.delete(editsDuringHydration);
          });

        if (preserveSubscriptions) {
          this.#restoreProviderSubscriptions();
        }
        this.#rebindStreams();
        return; // Exit retry loop on success
      } catch (error) {
        lastError = ensureError(error, 'PerpsController.performInitialization');

        this.#logError(
          lastError,
          this.#getErrorContext(
            'performInitialization',
            {
              attempt,
              maxAttempts,
            },
            CONNECTION_ERROR_TAGS,
          ),
        );

        // If not the last attempt, wait before retrying (exponential backoff)
        if (attempt < maxAttempts) {
          const delay = baseDelay * Math.pow(2, attempt - 1); // 1s, 2s
          this.#debugLog(
            `PerpsController: Retrying initialization in ${delay}ms`,
            {
              attempt,
              maxAttempts,
              error: lastError.message,
            },
          );
          await wait(delay);
        }
      }
    }

    this.isInitialized = false;
    this.update((state) => {
      state.initializationState = InitializationState.Failed;
      state.effectiveProvider = null;
      state.initializationError = lastError?.message ?? 'Unknown error';
    });
    this.#initializationPromise = null; // Clear promise to allow retry

    this.#debugLog('PerpsController: Initialization failed', {
      error: lastError?.message,
      attempts: maxAttempts,
      timestamp: new Date().toISOString(),
    });
  }

  /**
   * Instantiate provider instances based on current state and register them.
   * Selects and assigns the active provider instance from the registry.
   * Future providers can be added here with their own authentication patterns:
   * - Some might use API keys: new BinanceProvider({ apiKey, apiSecret })
   * - Some might use different wallet patterns: new GMXProvider({ signer })
   * - Some might not need auth at all: new DydxProvider()
   */
  #createProviders(): void {
    const { activeProvider } = this.state;
    this.#providersExcludedByAccess.clear();

    this.#debugLog(
      'PerpsController: Creating provider with HIP-3 configuration',
      {
        hip3Enabled: this.#hip3Enabled,
        hip3AllowlistMarkets: this.#hip3AllowlistMarkets,
        hip3BlocklistMarkets: this.#hip3BlocklistMarkets,
        hip3ConfigSource: this.#hip3ConfigSource,
        isTestnet: this.state.isTestnet,
        activeProvider,
      },
    );

    // Always create HyperLiquid provider as the base provider
    const hyperLiquidProvider = new HyperLiquidProvider({
      isTestnet: this.state.isTestnet,
      getCurrentIsTestnet: (): boolean => this.state.isTestnet,
      hip3Enabled: this.#hip3Enabled,
      allowlistMarkets: this.#hip3AllowlistMarkets,
      blocklistMarkets: this.#hip3BlocklistMarkets,
      priceDeviationLimit: this.#priceDeviationLimit,
      platformDependencies: this.#options.infrastructure,
      messenger: this.messenger,
      builderAddressTestnet:
        this.#options.clientConfig?.providerCredentials?.hyperliquid
          ?.builderAddressTestnet,
      builderAddressMainnet:
        this.#options.clientConfig?.providerCredentials?.hyperliquid
          ?.builderAddressMainnet,
      subscriptionBuilderAddressTestnet:
        this.#options.clientConfig?.providerCredentials?.hyperliquid
          ?.subscriptionBuilderAddressTestnet,
      subscriptionBuilderAddressMainnet:
        this.#options.clientConfig?.providerCredentials?.hyperliquid
          ?.subscriptionBuilderAddressMainnet,
      onChaseOrderMaxDistanceReached: this.#publishChaseOrderMaxDistanceReached,
      onWaitingChaseSettled: this.#onWaitingChaseSettled,
      getAgentSigner: this.#agentBindings.resolve,
      hasAgentSource: this.#agentBindings.hasSource,
      onAgentRejected: (account, agentAddress): void => {
        this.#agentBindings.release(account, agentAddress);
        this.#options.clientConfig?.providerCredentials?.hyperliquid?.onAgentRejected?.(
          account,
          agentAddress,
        );
      },
    });
    this.providers.set('hyperliquid', hyperLiquidProvider);

    // Register Lighter provider if enabled (POC). Dynamic import so clients
    // that do not ship the Lighter files skip registration silently, and so
    // bundlers can code-split it out when it is not enabled.
    // Uses .then()/.catch() instead of await because #createProviders is not
    // async; registration completing asynchronously is fine since the provider
    // is only used when explicitly enabled and selected.
    this.#lighterLoadError = null;
    const isLighterEnabled = this.#isLighterProviderEnabled();
    // Without a venue the protocol is never loaded. The fence check needs the
    // instance, so it runs again at registration.
    const isLighterPermitted = this.#isProviderPermittedByAccess(
      'lighter',
      true,
    );
    if (isLighterEnabled && !isLighterPermitted) {
      this.#providersExcludedByAccess.set('lighter', false);
    }
    if (isLighterEnabled && isLighterPermitted) {
      const loadProvider =
        this.#options.clientConfig?.providerCredentials?.lighter?.loadProvider;
      // NOTE: Keep the path in a variable so bundlers that ignore the
      // webpackIgnore magic comment (e.g. Metro) cannot statically resolve the
      // import and pull the Lighter provider into the client bundle.
      const lighterModulePath = './providers/LighterProvider';
      this.#lighterRegistrationPromise = Promise.resolve()
        .then(() =>
          loadProvider
            ? loadProvider()
            : import(/* webpackIgnore: true */ lighterModulePath),
        )
        .then(
          ({ LighterProvider }) => {
            this.registerLighterProvider(LighterProvider);
            return;
          },
          (error: unknown) => this.handleLighterImportError(error),
        )
        .catch((error: unknown) =>
          this.#logError(
            ensureError(error, 'PerpsController.registerLighterProvider'),
            this.#getErrorContext(
              'createProviders.lighter',
              undefined,
              CONNECTION_ERROR_TAGS,
            ),
          ),
        );
    }
  }

  /**
   * Registers the Lighter provider after dynamic import resolves.
   *
   * Extracted from the import().then() callback so it can be tested directly
   * (Jest cannot resolve dynamic imports without --experimental-vm-modules).
   *
   * @param LighterProviderClass - Constructor class for the Lighter provider.
   */
  protected registerLighterProvider(
    LighterProviderClass: new (opts: {
      isTestnet: boolean;
      chaseTestnetProbe?: boolean;
      platformDependencies: PerpsPlatformDependencies;
      messenger: PerpsControllerMessenger;
      lighterAuthConfig: LighterAuthConfig;
      signerBridge?: LighterSignerBridge;
      socketIdleCloseMs?: number;
    }) => PerpsProvider,
  ): void {
    const lighterIsTestnet = isProviderOnTestnet(
      'lighter',
      this.state.isTestnet,
    );
    const lighter =
      this.#options.clientConfig?.providerCredentials?.lighter ?? {};
    const lighterProvider = new LighterProviderClass({
      isTestnet: lighterIsTestnet,
      ...(lighterIsTestnet && lighter.chaseTestnetProbe === true
        ? { chaseTestnetProbe: true }
        : {}),
      platformDependencies: this.#options.infrastructure,
      messenger: this.messenger,
      signerBridge: lighter.signerBridge,
      ...(lighter.socketIdleCloseMs === undefined
        ? {}
        : { socketIdleCloseMs: lighter.socketIdleCloseMs }),
      lighterAuthConfig: {
        enabled: lighter.enabled,
        accountIndex: lighterIsTestnet
          ? lighter.accountIndexTestnet
          : lighter.accountIndexMainnet,
        apiKeyIndex: lighter.apiKeyIndex,
        integratorAccountIndex: lighterIsTestnet
          ? lighter.integratorAccountIndexTestnet
          : lighter.integratorAccountIndexMainnet,
      },
    });
    const hasFence = typeof lighterProvider.setAccess === 'function';
    if (!this.#isProviderPermittedByAccess('lighter', hasFence)) {
      this.#providersExcludedByAccess.set('lighter', hasFence);
      this.#debugLog(
        'PerpsController: Lighter provider not permitted by access',
      );
      return;
    }
    lighterProvider.setAccess?.(this.state.perpsAccess);
    this.providers.set('lighter', lighterProvider);
    this.#debugLog('PerpsController: Lighter provider registered', {
      isTestnet: lighterIsTestnet,
    });
  }

  /**
   * Handles a Lighter provider module that failed to load.
   *
   * A module that cannot be found or fetched (MODULE_NOT_FOUND,
   * ERR_MODULE_NOT_FOUND, a browser that could not fetch it) is expected when a
   * client does not ship Lighter for its bundler → debug log. Any other load
   * failure, such as a chunk error from the client's loader or a module that
   * throws while it runs → Sentry. Either way Lighter stays unregistered and
   * `switchProvider('lighter')` returns the reason.
   *
   * @param error - The error the module load rejected with.
   */
  protected handleLighterImportError(error: unknown): void {
    const loadError = ensureError(
      error,
      'PerpsController.importLighterProvider',
    );
    const hasLoader = Boolean(
      this.#options.clientConfig?.providerCredentials?.lighter?.loadProvider,
    );
    this.#lighterLoadError = `Lighter provider failed to load (${loadError.message}).${
      hasLoader
        ? ''
        : ' Pass providerCredentials.lighter.loadProvider to load it from @metamask/perps-controller/providers/lighter.'
    }`;
    const code = hasProperty(loadError, 'code') ? loadError.code : undefined;
    const isModuleUnavailable =
      code === 'MODULE_NOT_FOUND' ||
      code === 'ERR_MODULE_NOT_FOUND' ||
      (loadError instanceof TypeError &&
        MODULE_FETCH_FAILURE_PATTERN.test(loadError.message));
    if (isModuleUnavailable) {
      this.#debugLog(
        'PerpsController: Lighter provider module not available, skipping registration',
        { error: this.#lighterLoadError },
      );
    } else {
      this.#logError(
        loadError,
        this.#getErrorContext(
          'createProviders.lighter',
          undefined,
          CONNECTION_ERROR_TAGS,
        ),
      );
    }
  }

  /**
   * Assigns the active provider instance based on the current activeProvider state.
   * Separated from #createProviders so it runs after async provider registration settles.
   */
  #assignActiveProvider(): void {
    const { activeProvider } = this.state;
    const hyperLiquidProvider = this.providers.get('hyperliquid');

    if (!hyperLiquidProvider) {
      throw new Error(
        'HyperLiquid provider not registered — cannot assign active provider',
      );
    }

    if (activeProvider === 'aggregated') {
      // The persisted default venue routes writes that do not name one and
      // backs default-routed reads. Fall back to HyperLiquid in memory when
      // the saved default is not registered (for example Lighter failed to
      // load), but preserve the preference for a later successful initialization.
      const defaultProvider =
        isPerpsProviderType(this.state.defaultProvider) &&
        this.providers.has(this.state.defaultProvider)
          ? this.state.defaultProvider
          : 'hyperliquid';
      this.activeProviderInstance = new AggregatedPerpsProvider({
        providers: this.providers,
        defaultProvider,
        infrastructure: this.#options.infrastructure,
        isTestnet: this.state.isTestnet,
      });
      this.#debugLog(
        'PerpsController: Using aggregated provider (multi-provider)',
        { registeredProviders: Array.from(this.providers.keys()) },
      );
    } else if (activeProvider === 'hyperliquid') {
      this.activeProviderInstance = hyperLiquidProvider;
      this.#debugLog(
        `PerpsController: Using direct provider (${activeProvider})`,
      );
    } else {
      // Any other direct provider, including a value persisted by an older
      // version whose venue has since been removed. `activeProvider` is
      // persisted, so throwing here would fail initialization on every
      // launch — the stale value must self-heal.
      const directProvider = this.providers.get(activeProvider);
      if (directProvider) {
        this.activeProviderInstance = directProvider;
      } else {
        this.#debugLog(
          `PerpsController: ${activeProvider} provider not available, falling back to hyperliquid`,
        );
        this.activeProviderInstance = hyperLiquidProvider;
        this.update((state) => {
          state.activeProvider = 'hyperliquid';
        });
      }
      this.#debugLog(
        `PerpsController: Using direct provider (${this.activeProviderInstance === hyperLiquidProvider ? 'hyperliquid' : activeProvider})`,
      );
    }

    const effectiveProvider =
      this.activeProviderInstance instanceof AggregatedPerpsProvider
        ? this.activeProviderInstance.getWriteProviderId()
        : this.state.activeProvider;
    this.update((state) => {
      state.effectiveProvider = isPerpsProviderType(effectiveProvider)
        ? effectiveProvider
        : 'hyperliquid';
    });
  }

  /**
   * Generate standard error context for Logger.error calls with searchable tags and context.
   * Enables Sentry dashboard filtering by feature, provider, and network.
   *
   * @param method - The method name where the error occurred
   * @param extra - Optional additional context fields (becomes searchable context data)
   * @param errorTags - Optional bounded tags used by error dashboards
   * @returns PerpsLoggerOptions with tags (searchable) and context (searchable)
   * @private
   * @example
   * this.#logError(error, this.#getErrorContext('placeOrder', { symbol: 'BTC', operation: 'validate' }));
   * // Creates searchable tags: feature:perps, provider:hyperliquid, network:mainnet
   * // Creates searchable context: perps_controller.method:placeOrder, perps_controller.symbol:BTC, perps_controller.operation:validate
   */
  #getErrorContext(
    method: string,
    extra?: Record<string, unknown>,
    errorTags?: PerpsErrorTags,
  ): PerpsLoggerOptions {
    return createPerpsErrorContext({
      contextName: 'PerpsController',
      method,
      provider: this.state.activeProvider,
      network: this.state.isTestnet ? 'testnet' : 'mainnet',
      errorTags,
      data: extra,
    });
  }

  /**
   * Returns current controller state as PerpsControllerState.
   * Used by createServiceContext to avoid deep type instantiation when building stateManager.
   *
   * @returns The current controller state cast to PerpsControllerState.
   */
  #getControllerState(): PerpsControllerState {
    return this.state;
  }

  /**
   * Build a filter function that mirrors the provider's allowlist/blocklist
   * logic so that Terminal API results are filtered identically.
   *
   * @returns Filter predicate accepting a market symbol.
   */
  #buildMarketAllowedFilter(): (symbol: string) => boolean {
    const hip3Enabled = this.#hip3Enabled;
    const compiledAllowlist = this.#compilePatternsSafely(
      this.#hip3AllowlistMarkets,
    );
    const compiledBlocklist = this.#compilePatternsSafely(
      this.#hip3BlocklistMarkets,
    );
    // A venue listed by access but outside today's HIP-3 configuration (a
    // program DEX) is not gated by the kill switch or the allowlist.
    const configuredDexes = new Set(this.#getConfiguredHyperLiquidDexes());
    const access = this.state.perpsAccess;
    return (symbol: string) => {
      const { dex } = parseAssetName(symbol);
      const isAccessOnlyVenue =
        access !== null &&
        dex !== null &&
        !configuredDexes.has(dex) &&
        findVenueAccess(access.venues, 'hyperliquid', dex)?.listed === true;
      return shouldIncludeMarket(
        symbol,
        dex,
        hip3Enabled || isAccessOnlyVenue,
        isAccessOnlyVenue ? [] : compiledAllowlist,
        compiledBlocklist,
      );
    };
  }

  /**
   * Compile market patterns safely, skipping any that fail validation.
   *
   * @param patterns - Raw pattern strings from config.
   * @returns Compiled patterns (invalid entries silently skipped).
   */
  #compilePatternsSafely(patterns: string[]): CompiledMarketPattern[] {
    const compiled: CompiledMarketPattern[] = [];
    for (const pattern of patterns) {
      try {
        compiled.push({ pattern, matcher: compileMarketPattern(pattern) });
      } catch {
        // Invalid patterns silently skipped — logged at provider level.
      }
    }
    return compiled;
  }

  /**
   * Create a ServiceContext for dependency injection into services
   * Provides all orchestration dependencies (tracing, analytics, state management)
   *
   * @param method - Method name for error context
   * @param additionalContext - Optional additional context (e.g., rewardsController, streamManager)
   * @returns ServiceContext with all required dependencies
   */
  #createServiceContext(
    method: string,
    additionalContext?: Partial<ServiceContext>,
  ): ServiceContext {
    return {
      tracingContext: {
        provider: this.state.activeProvider,
        isTestnet: this.state.isTestnet,
      },
      errorContext: {
        controller: 'PerpsController',
        method,
      },
      stateManager: {
        update: (updater: (state: PerpsControllerState) => void) =>
          // Using `@ts-ignore` instead of `@ts-expect-error` since this error
          // comes and goes after unrelated changes.
          // eslint-disable-next-line @typescript-eslint/ban-ts-comment
          // @ts-ignore: TS2589: Type instantiation is excessively deep and possibly infinite.
          this.update(updater),
        getState: (): PerpsControllerState => this.#getControllerState(),
      },
      ...additionalContext,
    };
  }

  /**
   * Ensure TradingService has controller dependencies set.
   * RewardsIntegrationService uses messenger internally for controller access.
   */
  #ensureTradingServiceDeps(): void {
    this.#tradingService.setControllerDependencies({
      rewardsIntegrationService: this.#rewardsIntegrationService,
    });
  }

  /**
   * Get the currently active provider.
   * In aggregated mode, returns AggregatedPerpsProvider which routes to underlying providers.
   * In single provider mode, returns HyperLiquidProvider directly.
   *
   * @returns The active provider (aggregated wrapper or direct provider based on mode)
   * @throws Error if provider is not initialized or reinitializing
   */
  getActiveProvider(): PerpsProvider {
    const error = this.#getReadinessErrorCode();
    if (error) {
      this.update((state) => {
        state.lastError = error;
        state.lastUpdateTimestamp = Date.now();
      });
      throw new Error(error);
    }

    // Return the active provider instance (set during initialization based on providerMode)
    if (!this.activeProviderInstance) {
      this.update((state) => {
        state.lastError = PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE;
        state.lastUpdateTimestamp = Date.now();
      });
      throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE);
    }

    return this.activeProviderInstance;
  }

  /**
   * Await in-flight initialization, then return the active provider.
   * Use for async action methods (trading, deposits, withdrawals) that should
   * tolerate an in-progress cold-start or reconnection instead of failing
   * immediately with CLIENT_NOT_INITIALIZED.
   *
   * Synchronous callers that need fail-fast behaviour should keep using
   * getActiveProvider() directly.
   *
   * @returns The active provider once initialization completes.
   */
  async #getActiveProviderWhenReady(): Promise<PerpsProvider> {
    return await this.#awaitProviderLifecycleThen(() =>
      this.getActiveProvider(),
    );
  }

  /**
   * The lifecycle operation an action must settle before selecting a
   * provider, or undefined when the lifecycle is settled.
   *
   * @returns The first unsettled lifecycle operation, if any.
   */
  #getPendingLifecycleOperation(): Promise<void> | undefined {
    if (this.#disconnectOperationPromise) {
      return this.#disconnectOperationPromise;
    }
    if (this.#reinitializationOperationPromise) {
      return this.#reinitializationOperationPromise;
    }
    const pendingInitialization = this.#initializationPromise;
    if (
      this.state.initializationState === InitializationState.Initializing &&
      pendingInitialization
    ) {
      return pendingInitialization;
    }
    return undefined;
  }

  /**
   * Wait for in-flight disconnect, initialization and reinitialization to
   * settle, and give a reconnect's initialization a bounded window to start,
   * then run `select` in the same turn as the final lifecycle check.
   *
   * @param select - The provider selection to run at the settled point.
   * @returns The selection's result.
   */
  async #awaitProviderLifecycleThen<Selected>(
    select: () => Selected,
  ): Promise<Selected> {
    const issuedContext = this.#getActionContext();
    let awaitedDisconnect = false;
    let awaitedInitializationStart = false;
    while (true) {
      const pendingDisconnect = this.#disconnectOperationPromise;
      const pendingInitialization = this.#initializationPromise;
      const pending = this.#getPendingLifecycleOperation();
      if (!pending) {
        // Clients reconnect with disconnect() followed by init(), and the
        // disconnect settles before init() is called. Give that init a
        // bounded window to start rather than failing an action the
        // reconnect will serve. Nothing here starts a connection the client
        // did not ask for.
        if (
          awaitedDisconnect &&
          !awaitedInitializationStart &&
          !this.isInitialized &&
          !pendingInitialization
        ) {
          awaitedInitializationStart = true;
          await this.#waitForInitializationStart(
            PERPS_CONSTANTS.ConnectionTimeoutMs,
          );
          continue;
        }

        if (awaitedDisconnect && this.#getActionContext() !== issuedContext) {
          throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
        }

        // The settled point: run the selection here, in the same turn as
        // the final checks.
        return select();
      }

      if (pending === pendingDisconnect) {
        awaitedDisconnect = true;
      }
      await pending;
    }
  }

  /**
   * Return whether the selected account can submit actions through the active
   * provider route. Providers without an account-support check remain
   * supported for backward compatibility.
   *
   * @param params - Optional provider route.
   * @returns The provider-owned account support result.
   */
  async getAccountSupport(
    params?: GetAccountSupportParams,
  ): Promise<PerpsAccountSupport> {
    const provider = await this.#getActiveProviderWhenReady();
    if (this.#hasConflictingProviderRoute(params?.providerId, provider)) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
    }
    return provider.getAccountSupport
      ? provider.getAccountSupport(params)
      : { isSupported: true };
  }

  /**
   * Check a wallet’s venue registration once, without signing.
   *
   * Defaults to the active session account when `params.address` is omitted.
   * The named ID resolves against the provider registry, so a caller can ask
   * about a venue that is registered but not active. Unknown IDs and known
   * but unregistered venues reject with `PROVIDER_NOT_FOUND`; provider
   * errors propagate rather than reporting the wallet as unregistered.
   *
   * @param params - Explicit provider route and optional account address.
   * @returns Registration status and the account index when the venue has one.
   */
  async getExchangeAccountStatus(
    params: GetExchangeAccountStatusParams,
  ): Promise<ExchangeAccountStatus> {
    if (params.address?.trim().length === 0) {
      throw new Error(
        'Exchange account status lookup requires a non-empty address',
      );
    }
    const provider = await this.#awaitProviderLifecycleThen(() =>
      this.#selectRegisteredProvider(params.providerId),
    );
    return await this.#readExchangeAccountStatus(provider, params);
  }

  /**
   * Refresh the venue balance and registration after a deposit or withdrawal
   * settles, or retry a failed snapshot read.
   *
   * @param params - Explicit provider route.
   * @returns Whether this refresh confirmed a fresh balance and registration,
   * failed, or was superseded by a context change or newer update.
   */
  async refreshVenueAccount(
    params: RefreshVenueAccountParams,
  ): Promise<RefreshVenueAccountResult> {
    const address = this.#reconcileSelectedTradingAddress();
    if (!address) {
      throw new Error(PERPS_ERROR_CODES.NO_ACCOUNT_SELECTED);
    }
    const { providerId } = params;
    const provider = this.#selectRegisteredProvider(providerId);
    return await this.#refreshVenueAccountSnapshot(
      providerId,
      provider,
      address,
    );
  }

  async #readExchangeAccountStatus(
    provider: PerpsProvider,
    params: GetExchangeAccountStatusParams,
  ): Promise<ExchangeAccountStatus> {
    return provider.getExchangeAccountStatus
      ? await provider.getExchangeAccountStatus(params)
      : { registered: true };
  }

  /**
   * Report the venue a withdrawal will sign on, using the same provider
   * resolution and the same refusal as `withdraw`.
   *
   * While several venues are registered, a withdrawal without an explicit
   * venue is refused with `PROVIDER_ROUTE_REQUIRED` rather than falling back
   * to the routing default. This query reports that refusal as a
   * `route_required` result instead of throwing, so callers cannot mistake it
   * for a provider error or fail open around it. An explicit route that names
   * an unknown venue, or that conflicts with the active direct provider,
   * still throws `PROVIDER_NOT_FOUND`, matching `getAccountSupport`.
   *
   * Note that a no-argument `getAccountSupport` read routes through the
   * routing default even when `withdraw` would refuse; use this method to
   * learn which venue a withdrawal would actually use.
   *
   * @param params - Optional provider route, matching the route `withdraw` accepts.
   * @returns The resolved venue, or the route-required refusal.
   */
  async resolveWithdrawalRoute(
    params?: ResolveWithdrawalRouteParams,
  ): Promise<WithdrawalRoute> {
    const providerId = params?.providerId;
    const unroutedRefusal = this.#getUnroutedAggregatedWriteRefusal(providerId);
    if (unroutedRefusal) {
      return { status: 'route_required', error: unroutedRefusal.error };
    }

    const provider = await this.#getActiveProviderWhenReady();
    const resolvedRefusal = this.#getUnroutedAggregatedWriteRefusal(
      providerId,
      provider,
    );
    if (resolvedRefusal) {
      return { status: 'route_required', error: resolvedRefusal.error };
    }

    if (this.#hasConflictingProviderRoute(providerId, provider)) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
    }

    if (provider instanceof AggregatedPerpsProvider) {
      if (providerId !== undefined && !provider.hasProvider(providerId)) {
        throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
      }
      return {
        status: 'resolved',
        providerId: provider.getWriteProviderId(providerId),
      };
    }

    const directProviderId = this.#getDirectProviderId(provider);
    if (directProviderId !== undefined) {
      return {
        status: 'resolved',
        providerId: directProviderId,
      };
    }

    if (!isPerpsProviderType(provider.protocolId)) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
    }

    return {
      status: 'resolved',
      providerId: provider.protocolId,
    };
  }

  /**
   * Identify the account, network and provider an action runs under.
   *
   * @returns A key that changes when any of them changes.
   */
  #getActionContext(): string {
    const address = getSelectedEvmAccountFromMessenger(this.messenger)?.address;
    return [
      address?.toLowerCase() ?? '',
      this.state.isTestnet ? 'testnet' : 'mainnet',
      this.state.activeProvider,
    ].join('|');
  }

  #getReadinessErrorCode(): PerpsErrorCode | undefined {
    if (this.isCurrentlyReinitializing()) {
      return PERPS_ERROR_CODES.CLIENT_REINITIALIZING;
    }
    if (
      this.state.initializationState !== InitializationState.Initialized ||
      !this.isInitialized
    ) {
      return PERPS_ERROR_CODES.CLIENT_NOT_INITIALIZED;
    }
    return undefined;
  }

  #selectRegisteredProvider(providerId: PerpsProviderType): PerpsProvider {
    const error = this.#getReadinessErrorCode();
    if (error) {
      throw new Error(error);
    }
    const provider = isPerpsProviderType(providerId)
      ? this.providers.get(providerId)
      : undefined;
    if (!provider) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
    }
    return provider;
  }

  /**
   * Get the currently active provider, returning null if not available
   * Use this method when the caller can gracefully handle a missing provider
   * (e.g., UI components during initialization or reconnection)
   *
   * @returns The active provider, or null if not initialized/reinitializing
   */
  getActiveProviderOrNull(): PerpsProvider | null {
    if (this.#getReadinessErrorCode()) {
      return null;
    }

    // Return the active provider instance or null if not found
    return this.activeProviderInstance ?? null;
  }

  /**
   * Get order capabilities through the active provider route used by order
   * placement. The query waits for in-flight initialization and reports an
   * explicit unavailable status when no provider route can answer reliably.
   *
   * @param params - Market and optional provider route.
   * @returns Provider-owned order capabilities.
   */
  async getOrderCapabilities(
    params: GetOrderCapabilitiesParams,
  ): Promise<PerpsOrderCapabilities> {
    let activeProvider: PerpsProvider;
    try {
      activeProvider = await this.#getActiveProviderWhenReady();
    } catch (error) {
      this.#debugLog('PerpsController: Order capabilities unavailable', {
        error: ensureError(error, 'PerpsController.getOrderCapabilities')
          .message,
      });
      return this.#getUnavailableOrderCapabilities(
        'provider_unavailable',
        params.providerId,
      );
    }

    const resolvedProviderId =
      params.providerId ?? this.#getDirectProviderId(activeProvider);
    if (this.#hasConflictingProviderRoute(params.providerId, activeProvider)) {
      return this.#getUnavailableOrderCapabilities(
        'provider_not_routable',
        resolvedProviderId,
      );
    }
    if (!activeProvider.getOrderCapabilities) {
      return this.#getUnavailableOrderCapabilities(
        'not_implemented',
        resolvedProviderId,
      );
    }

    try {
      const capabilities = await activeProvider.getOrderCapabilities(params);
      if (
        capabilities.status === 'unavailable' &&
        capabilities.providerId === undefined &&
        resolvedProviderId !== undefined
      ) {
        return { ...capabilities, providerId: resolvedProviderId };
      }
      return capabilities;
    } catch (error) {
      const safeError = ensureError(
        error,
        'PerpsController.getOrderCapabilities',
      );
      this.#debugLog('PerpsController: Order capabilities unavailable', {
        error: safeError.message,
      });
      return this.#getUnavailableOrderCapabilities(
        'provider_unavailable',
        resolvedProviderId,
      );
    }
  }

  /**
   * Get the margin mode the market is currently locked to by an open
   * position or resting order, through the active provider route used by
   * order placement. Never throws; failures report an unavailable status.
   *
   * @param params - Market and optional provider route.
   * @returns The provider-reported margin-mode lock.
   */
  async getMarginModeLock(
    params: GetMarginModeLockParams,
  ): Promise<PerpsMarginModeLock> {
    let activeProvider: PerpsProvider;
    try {
      activeProvider = await this.#getActiveProviderWhenReady();
    } catch (error) {
      this.#debugLog('PerpsController: Margin mode lock unavailable', {
        error: ensureError(error, 'PerpsController.getMarginModeLock').message,
      });
      return this.#getUnavailableMarginModeLock(
        'provider_unavailable',
        params.providerId,
      );
    }

    const resolvedProviderId =
      params.providerId ?? this.#getDirectProviderId(activeProvider);
    if (this.#hasConflictingProviderRoute(params.providerId, activeProvider)) {
      return this.#getUnavailableMarginModeLock(
        'provider_not_routable',
        resolvedProviderId,
      );
    }
    if (!activeProvider.getMarginModeLock) {
      return this.#getUnavailableMarginModeLock(
        'not_implemented',
        resolvedProviderId,
      );
    }

    try {
      const lock = await activeProvider.getMarginModeLock(params);
      if (
        lock.status === 'unavailable' &&
        lock.providerId === undefined &&
        resolvedProviderId !== undefined
      ) {
        return { ...lock, providerId: resolvedProviderId };
      }
      return lock;
    } catch (error) {
      this.#debugLog('PerpsController: Margin mode lock unavailable', {
        error: ensureError(error, 'PerpsController.getMarginModeLock').message,
      });
      return this.#getUnavailableMarginModeLock(
        'provider_unavailable',
        resolvedProviderId,
      );
    }
  }

  /**
   * Get how much margin an isolated position can take in (`maxAdd`, what the
   * venue's isolated margin update accepts) and release (`maxRemove`),
   * through the active provider route used by order placement. Never throws;
   * failures report an unavailable status.
   *
   * @param params - Market and optional provider route.
   * @returns The limits, or a typed unavailable result.
   */
  async getMarginAdjustmentLimits(
    params: GetMarginAdjustmentLimitsParams,
  ): Promise<MarginAdjustmentLimits> {
    try {
      const activeProvider = await this.#getActiveProviderWhenReady();
      if (
        this.#hasConflictingProviderRoute(params.providerId, activeProvider) ||
        !activeProvider.getMarginAdjustmentLimits
      ) {
        return { status: 'unavailable', reason: 'provider' };
      }
      return await activeProvider.getMarginAdjustmentLimits(params);
    } catch (error) {
      this.#debugLog('PerpsController: Margin adjustment limits unavailable', {
        error: ensureError(error, 'PerpsController.getMarginAdjustmentLimits')
          .message,
      });
      return { status: 'unavailable', reason: 'provider' };
    }
  }

  /**
   * Get venue metadata (margin tiers, delisted, max leverage, isolated-only)
   * for one market, or for every market when `symbol` is omitted. Reads the
   * provider's own market list, which Hyperliquid builds from its session
   * `meta` cache, never a Terminal snapshot. In aggregated mode it reads one
   * venue: `providerId`, else the default provider.
   *
   * @param params - Optional market and provider route.
   * @returns One market's metadata when `symbol` is set, otherwise a list.
   * @throws `MARKET_NOT_FOUND` when no market has that symbol,
   * `PROVIDER_NOT_FOUND` when the route conflicts with the active provider or
   * names an unregistered venue, or the venue's error when its read fails.
   */
  getMarketMeta(
    params: GetMarketMetaParams & { symbol: string },
  ): Promise<PerpsMarketMeta>;

  getMarketMeta(
    params?: GetMarketMetaParams & { symbol?: undefined },
  ): Promise<PerpsMarketMeta[]>;

  getMarketMeta(
    params?: GetMarketMetaParams,
  ): Promise<PerpsMarketMeta | PerpsMarketMeta[]>;

  async getMarketMeta(
    params?: GetMarketMetaParams,
  ): Promise<PerpsMarketMeta | PerpsMarketMeta[]> {
    const provider = await this.#getActiveProviderWhenReady();
    const providerId = params?.providerId;
    if (this.#hasConflictingProviderRoute(providerId, provider)) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
    }
    const symbol = params?.symbol;
    const metas = await this.#readMarketMetas(
      provider,
      providerId,
      symbol === undefined ? undefined : { symbols: [symbol] },
    );
    if (symbol === undefined) {
      return metas;
    }
    const meta = metas.find(
      (item) => item.symbol.toLowerCase() === symbol.toLowerCase(),
    );
    if (!meta) {
      throw new Error(PERPS_ERROR_CODES.MARKET_NOT_FOUND);
    }
    return meta;
  }

  /**
   * Read one venue's market list as metadata. The aggregated list drops a
   * failed venue, so the routed venue is read alone: a failure rejects
   * instead of reading as missing markets.
   *
   * @param provider - Active provider.
   * @param providerId - Optional explicit route.
   * @param marketsParams - Optional market filter and cache bypass.
   * @returns The venue's markets as metadata.
   */
  async #readMarketMetas(
    provider: PerpsProvider,
    providerId: PerpsProviderType | undefined,
    marketsParams?: GetMarketsParams,
  ): Promise<PerpsMarketMeta[]> {
    const markets =
      provider instanceof AggregatedPerpsProvider
        ? await provider.getProviderMarkets(
            provider.getWriteProviderId(providerId),
            marketsParams,
          )
        : await provider.getMarkets(marketsParams);
    return markets.map((market): PerpsMarketMeta => ({
      symbol: market.name,
      marginTiers: market.marginTiers ?? null,
      isDelisted: market.isDelisted === true,
      maxLeverage: market.maxLeverage,
      onlyIsolated: !isCrossMarginSupported(market),
    }));
  }

  /**
   * Stream every market's metadata (margin tiers, delisting, max leverage,
   * Cross support) from the routed venue. The callback receives the current
   * list at once, from the provider's session cache, then a new list when the
   * venue's own stream shows that its markets changed (a listing or a
   * delisting) and after a reconnect. There is no timer, and nothing has to be
   * preloaded. A failed read goes to `onError`, leaves the last list current
   * and is retried with a bounded backoff; an empty list is never reported for
   * a failure. In aggregated mode an unrouted stream moves to a new default
   * provider.
   *
   * @param params - Optional provider route, callback and error handler.
   * @returns Cleanup function.
   */
  subscribeToMarketMeta(params: SubscribeMarketMetaParams): () => void {
    // Only the first read may come from the session cache: the channel reopens
    // because something changed.
    let skipCache = false;
    return this.#subscribeToChannel(
      'marketMeta',
      params,
      (channelParams) => {
        const stop = this.#openMarketMeta(channelParams, skipCache);
        skipCache = true;
        return stop;
      },
      { reopenOnReconnect: true },
    );
  }

  /**
   * Open the reads behind a `marketMeta` channel.
   *
   * @param params - The channel's parameters.
   * @param skipCache - Re-read the venue's metadata instead of the cache.
   * @returns A cleanup function to stop the reads.
   */
  #openMarketMeta(
    params: SubscribeMarketMetaParams,
    skipCache: boolean,
  ): () => void {
    const provider = this.getActiveProviderOrNull();
    if (
      !provider ||
      this.#hasConflictingProviderRoute(params.providerId, provider)
    ) {
      params.onError?.(new Error(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND));
      return () => undefined;
    }
    let closed = false;
    let reading = false;
    let readAgain = false;
    let last: string | undefined;
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    const stale =
      this.#staleMarketMeta.get(provider) ??
      new Set<PerpsProviderType | undefined>();
    this.#staleMarketMeta.set(provider, stale);
    // The venue read, also by a stream that follows the default provider.
    const venue =
      provider instanceof AggregatedPerpsProvider
        ? provider.getWriteProviderId(params.providerId)
        : undefined;
    const fail = (error: unknown): void => {
      if (!closed) {
        params.onError?.(
          ensureError(error, 'PerpsController.subscribeToMarketMeta'),
        );
      }
    };
    const read = (fresh: boolean): void => {
      if (reading) {
        // One read is enough for every change that arrives while one runs.
        readAgain = true;
        return;
      }
      reading = true;
      this.#readMarketMetas(provider, params.providerId, {
        // A venue part that could not be read is a failure, not a delisting.
        requireComplete: true,
        ...(fresh && { skipCache: true }),
      })
        .then((metas) => {
          if (closed) {
            return;
          }
          // An empty read is a failure, not a delisting.
          if (metas.length === 0) {
            throw new Error(PERPS_ERROR_CODES.MARKETS_FAILED);
          }
          if (fresh) {
            stale.delete(venue);
          }
          const list = JSON.stringify(metas);
          if (list !== last) {
            last = list;
            params.callback(metas);
          }
        })
        .catch(fail)
        .finally(() => {
          reading = false;
          if (readAgain && !closed) {
            readAgain = false;
            read(true);
          }
        })
        .catch(() => undefined);
    };
    let stopChanges: (() => void) | undefined;
    try {
      stopChanges = provider.subscribeToMarketChanges?.({
        providerId: params.providerId,
        // Changes come in bursts; one read after they settle covers them all.
        callback: () => {
          // Kept until a fresh read, in case this stream closes before its own.
          stale.add(venue);
          settleTimer ??= setTimeout(() => {
            settleTimer = undefined;
            read(true);
          }, MARKET_CHANGE_SETTLE_MS);
        },
        onError: fail,
      });
    } catch (error) {
      fail(error);
    }
    // After subscribing: the provider may report there, at once, a change
    // no one heard, which the session cache predates.
    const fresh = skipCache || stale.has(venue);
    if (fresh) {
      // This read covers what was reported so far.
      clearTimeout(settleTimer);
      settleTimer = undefined;
    }
    read(fresh);
    return () => {
      closed = true;
      clearTimeout(settleTimer);
      stopChanges?.();
    };
  }

  /**
   * Stream an isolated position's margin adjustment limits from the routed
   * provider's live account and position streams, with no venue reads. The
   * callback receives the current limits at once, then each change: the
   * same result `getMarginAdjustmentLimits` returns. A provider without the
   * stream, or a route that conflicts with the active provider, reports
   * `unavailable`/`provider` once.
   *
   * @param params - Market, optional route, callback and error handler.
   * @returns Cleanup function.
   */
  subscribeToMarginAdjustmentLimits(
    params: SubscribeMarginAdjustmentLimitsParams,
  ): () => void {
    return this.#subscribeToChannel(
      'marginAdjustmentLimits',
      params,
      (channelParams) => this.#openMarginAdjustmentLimits(channelParams),
    );
  }

  /**
   * Open the venue subscription behind a `marginAdjustmentLimits` channel.
   *
   * @param params - The channel's parameters.
   * @returns A cleanup function to remove the subscription.
   */
  #openMarginAdjustmentLimits(
    params: SubscribeMarginAdjustmentLimitsParams,
  ): () => void {
    const unsupported = (): (() => void) => {
      params.callback({ status: 'unavailable', reason: 'provider' });
      return () => undefined;
    };
    const provider = this.getActiveProviderOrNull();
    if (
      !provider ||
      this.#hasConflictingProviderRoute(params.providerId, provider)
    ) {
      return unsupported();
    }
    try {
      return this.#trackProviderSubscription(provider, (nextProvider) =>
        this.#hasConflictingProviderRoute(params.providerId, nextProvider) ||
        !nextProvider.subscribeToMarginAdjustmentLimits
          ? unsupported()
          : nextProvider.subscribeToMarginAdjustmentLimits(params),
      );
    } catch (error) {
      const safeError = ensureError(
        error,
        'PerpsController.subscribeToMarginAdjustmentLimits',
      );
      this.#logError(
        safeError,
        this.#getErrorContext(
          'subscribeToMarginAdjustmentLimits',
          { symbol: params.symbol, providerId: params.providerId },
          CONNECTION_ERROR_TAGS,
        ),
      );
      // Not a venue without the stream: it could not open now.
      params.onError?.(safeError);
      return () => undefined;
    }
  }

  /**
   * Stream the routed provider's WebSocket keepalive round trip, in whole
   * milliseconds. The callback receives the last measurement at once when
   * there is one, then each new one, at the keepalive's own cadence. A
   * provider without a keepalive measurement never calls back.
   *
   * @param params - Optional provider route, callback and error handler.
   * @returns Cleanup function.
   */
  subscribeToConnectionLatency(
    params: SubscribeConnectionLatencyParams,
  ): () => void {
    return this.#subscribeToChannel(
      'connectionLatency',
      params,
      (channelParams) => this.#openConnectionLatency(channelParams),
    );
  }

  /**
   * Open the venue subscription behind a `connectionLatency` channel.
   *
   * @param params - The channel's parameters.
   * @returns A cleanup function to remove the subscription.
   */
  #openConnectionLatency(params: SubscribeConnectionLatencyParams): () => void {
    const provider = this.getActiveProviderOrNull();
    if (
      !provider ||
      this.#hasConflictingProviderRoute(params.providerId, provider)
    ) {
      return () => undefined;
    }
    try {
      return this.#trackProviderSubscription(provider, (nextProvider) =>
        this.#hasConflictingProviderRoute(params.providerId, nextProvider)
          ? () => undefined
          : (nextProvider.subscribeToConnectionLatency?.(params) ??
            (() => undefined)),
      );
    } catch (error) {
      params.onError?.(
        ensureError(error, 'PerpsController.subscribeToConnectionLatency'),
      );
      return () => undefined;
    }
  }

  /**
   * Stream a market's post-discount fee rates for the selected account: the
   * `calculateFees` results for a taker and a maker fill, for `amount` when
   * given. The callback receives one read at once, then a new read only on
   * events: one of the account's own fills (its volume tier can change), an
   * account switch, a default provider change in aggregated mode, a Rewards
   * change (`rewards.subscribeToPerpsFeeChanges`), the expiry of a trading fee
   * grant, and `invalidateSubscriptionBenefits`. There is no repeating timer.
   * A failed read goes to `onError`, leaves the last rates current and is
   * retried with a bounded backoff; an unchanged read is not delivered.
   *
   * `calculateFees` prices the selected account only, so the stream takes no
   * account.
   *
   * @param params - Market, optional order type, amount and route, callback
   * and error handler.
   * @returns Cleanup function.
   */
  subscribeToFeeRates(params: SubscribeFeeRatesParams): () => void {
    // A reopen follows a failed read or a moved context, so it reads afresh.
    let skipCache = false;
    return this.#subscribeToChannel('feeRates', params, (channelParams) => {
      const stop = this.#openFeeRates(channelParams, skipCache);
      skipCache = true;
      return stop;
    });
  }

  /**
   * Open the reads behind a `feeRates` channel.
   *
   * @param params - The channel's parameters.
   * @param skipCache - Read the account's venue rates again at once.
   * @returns A cleanup function to stop the reads.
   */
  #openFeeRates(
    params: SubscribeFeeRatesParams,
    skipCache: boolean,
  ): () => void {
    if (!this.getActiveProviderOrNull()) {
      params.onError?.(new Error(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND));
      return () => undefined;
    }
    const { symbol, orderType, providerId, amount } = params;
    let closed = false;
    let readId = 0;
    let last: string | undefined;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    const read = (fresh: boolean): void => {
      readId += 1;
      const id = readId;
      const quote = async (
        isMaker: boolean,
        isFresh: boolean,
      ): Promise<FeeCalculationResult> =>
        await this.calculateFees({
          symbol,
          providerId,
          isMaker,
          orderType: orderType ?? (isMaker ? 'limit' : 'market'),
          ...(amount !== undefined && { amount }),
          ...(isFresh && { skipCache: true }),
        });
      // One venue read serves both quotes.
      (async (): Promise<[FeeCalculationResult, FeeCalculationResult]> => {
        const taker = await quote(false, fresh);
        return [taker, await quote(true, false)];
      })()
        .then(([taker, maker]) => {
          // Only the newest read is reported, so an older one never wins.
          if (closed || id !== readId) {
            return;
          }
          clearTimeout(expiryTimer);
          const expiresAt = this.#rewardsIntegrationService.getFeeGrantExpiry();
          const delay = (expiresAt ?? 0) - Date.now();
          // One deadline, set only for a grant that is still running.
          if (delay > 0) {
            expiryTimer = setTimeout(
              () => read(true),
              Math.min(delay, MAX_TIMEOUT_MS),
            );
          }
          const rates: PerpsFeeRates = { symbol, taker, maker };
          const key = JSON.stringify(rates);
          if (key !== last) {
            last = key;
            params.callback(rates);
          }
        })
        .catch((error: unknown) => {
          if (!closed && id === readId) {
            params.onError?.(
              ensureError(error, 'PerpsController.subscribeToFeeRates'),
            );
          }
        });
    };
    const refresh = (): void => read(true);
    this.#feeRateRefreshers.add(refresh);
    const stopRewards =
      this.#options.infrastructure.rewards.subscribeToPerpsFeeChanges?.(
        refresh,
      );
    let hasReceivedFills = false;
    const stopFills = this.subscribeToOrderFills({
      callback: (_fills, isSnapshot) => {
        const isInitialSnapshot = isSnapshot && !hasReceivedFills;
        hasReceivedFills = true;
        // The initial read covers the baseline. Later snapshots can include
        // fills the account made while the socket was down.
        if (isInitialSnapshot) {
          return;
        }
        // Fills come in bursts; one read after they settle covers them all.
        settleTimer ??= setTimeout(() => {
          settleTimer = undefined;
          refresh();
        }, FEE_CHANGE_SETTLE_MS);
      },
    });
    read(skipCache);
    // An account switch moves the channel, which reopens these reads.
    return () => {
      closed = true;
      clearTimeout(expiryTimer);
      clearTimeout(settleTimer);
      this.#feeRateRefreshers.delete(refresh);
      stopRewards?.();
      stopFills();
    };
  }

  /**
   * Report whether the selected (or given) account's trading agent is valid
   * for the routed venue (`PerpsTradingAgentValidity`). The callback receives
   * one read at once, then a new value on events only: an agent set or
   * cleared (`setAgentSigner`, `clearAgentSigners`), a venue rejection of the
   * agent, an account switch, and the agent's `validUntil` expiry, a single
   * timeout at that deadline. A venue without an agent step reports
   * `not_required`.
   *
   * @param params - Optional account and route, callback and error handler.
   * @returns Cleanup function.
   */
  subscribeToTradingAgentValidity(
    params: SubscribeTradingAgentValidityParams,
  ): () => void {
    return this.#subscribeToChannel(
      'tradingAgentValidity',
      params,
      (channelParams) => this.#openTradingAgentValidity(channelParams),
    );
  }

  /**
   * Open the venue subscription behind a `tradingAgentValidity` channel.
   *
   * @param params - The channel's parameters.
   * @returns A cleanup function to remove the subscription.
   */
  #openTradingAgentValidity(
    params: SubscribeTradingAgentValidityParams,
  ): () => void {
    const provider = this.getActiveProviderOrNull();
    if (
      !provider ||
      this.#hasConflictingProviderRoute(params.providerId, provider)
    ) {
      params.onError?.(new Error(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND));
      return () => undefined;
    }
    const open = (nextProvider: PerpsProvider): (() => void) => {
      if (!nextProvider.subscribeToTradingAgentValidity) {
        params.callback({ status: 'not_required' });
        return () => undefined;
      }
      return nextProvider.subscribeToTradingAgentValidity(params);
    };
    try {
      // An account switch rebinds the channel, which reads the new account's
      // agent afresh.
      return this.#trackProviderSubscription(provider, open);
    } catch (error) {
      params.onError?.(
        ensureError(error, 'PerpsController.subscribeToTradingAgentValidity'),
      );
      return () => undefined;
    }
  }

  #getUnavailableMarginModeLock(
    reason: MarginModeLockUnavailableReason,
    providerId: PerpsProviderType | undefined,
  ): PerpsMarginModeLock {
    return providerId
      ? { status: 'unavailable', providerId, reason }
      : { status: 'unavailable', reason };
  }

  /**
   * Build a Scale price ladder using the active provider's venue rules.
   *
   * @param params - Market, ladder bounds, count, optional sizing and explicit route.
   * @returns Provider-normalized prices with sizingPreview when supported, or a typed unavailable result.
   * @throws When bounds or sizing violate the provider's venue rules.
   */
  async getScalePriceLadder(
    params: GetScalePriceLadderParams,
  ): Promise<PerpsScalePriceLadder> {
    const intent = {
      ...params,
      sizing: params.sizing === undefined ? undefined : { ...params.sizing },
    };
    let activeProvider: PerpsProvider;
    try {
      activeProvider = await this.#getActiveProviderWhenReady();
    } catch (error) {
      this.#debugLog('PerpsController: Scale price ladder unavailable', {
        error: ensureError(error, 'PerpsController.getScalePriceLadder')
          .message,
      });
      return this.#getUnavailableScalePriceLadder(
        'provider_unavailable',
        intent.providerId,
      );
    }

    const resolvedProviderId =
      intent.providerId ?? this.#getDirectProviderId(activeProvider);
    if (this.#hasConflictingProviderRoute(intent.providerId, activeProvider)) {
      return this.#getUnavailableScalePriceLadder(
        'provider_not_routable',
        resolvedProviderId,
      );
    }
    if (!activeProvider.getScalePriceLadder) {
      return this.#getUnavailableScalePriceLadder(
        'not_implemented',
        resolvedProviderId,
      );
    }

    const result = await activeProvider.getScalePriceLadder(intent);
    if (
      result.status === 'unavailable' &&
      result.providerId === undefined &&
      resolvedProviderId !== undefined
    ) {
      return { ...result, providerId: resolvedProviderId };
    }
    return result;
  }

  #getUnavailableScalePriceLadder(
    reason: ScalePriceLadderUnavailableReason,
    providerId: PerpsProviderType | undefined,
  ): PerpsScalePriceLadder {
    return providerId
      ? { status: 'unavailable', providerId, reason }
      : { status: 'unavailable', reason };
  }

  /**
   * Build an unavailable capability response and omit unknown provider IDs.
   *
   * @param reason - Why capability discovery is unavailable.
   * @param providerId - Requested or resolved direct provider identity.
   * @returns Unavailable capability response.
   */
  #getUnavailableOrderCapabilities(
    reason: OrderCapabilitiesUnavailableReason,
    providerId: PerpsProviderType | undefined,
  ): PerpsOrderCapabilities {
    return providerId
      ? { status: 'unavailable', providerId, reason }
      : { status: 'unavailable', reason };
  }

  /**
   * Return the identity of a resolved direct provider when it is known.
   * Routing providers do not have one provider identity for every operation.
   *
   * @param provider - Resolved provider.
   * @returns Direct provider identity, if known.
   */
  #getDirectProviderId(provider: PerpsProvider): PerpsProviderType | undefined {
    if (provider.routesOrdersByProviderId) {
      return undefined;
    }
    return Array.from(this.providers.entries()).find(
      ([, candidate]) => candidate === provider,
    )?.[0];
  }

  /**
   * Check whether a resolved direct provider conflicts with an explicit route.
   * Aggregated mode owns its own per-operation routing.
   *
   * @param providerId - Explicit provider route, if any.
   * @param provider - Provider resolved after any in-flight initialization.
   * @returns Whether the route conflicts with the active provider mode.
   */
  #hasConflictingProviderRoute(
    providerId: PerpsProviderType | undefined,
    provider: PerpsProvider,
  ): boolean {
    return (
      providerId !== undefined &&
      !provider.routesOrdersByProviderId &&
      providerId !== provider.protocolId
    );
  }

  /**
   * Structured refusal for an aggregated-mode write that does not name a venue.
   *
   * When multiple venues are registered, a write without a `providerId` has
   * no unambiguous destination and is refused with `PROVIDER_ROUTE_REQUIRED`.
   * Direct modes and aggregated wrappers with one registered venue already
   * have exactly one destination, so their writes need no explicit route.
   *
   * Call it once before any expensive work (using the current state) and again
   * after the provider is resolved: a cold start can migrate direct state to
   * aggregated, so a write queued across that transition must be checked
   * against the provider it actually reaches.
   *
   * @param providerId - Explicit provider route, when supplied.
   * @param provider - Resolved provider, when initialization has settled.
   * @returns The refusal result, or undefined when the write may proceed.
   */
  #getUnroutedAggregatedWriteRefusal(
    providerId: PerpsProviderType | undefined,
    provider?: PerpsProvider,
  ):
    | {
        success: false;
        error: typeof PERPS_ERROR_CODES.PROVIDER_ROUTE_REQUIRED;
      }
    | undefined {
    if (providerId !== undefined) {
      return undefined;
    }
    // Before initialization the actual membership is unknown. Defer to the
    // check after provider resolution rather than refusing a one-venue fallback.
    const resolvedProvider = provider ?? this.getActiveProviderOrNull();
    if (resolvedProvider?.protocolId !== 'aggregated') {
      return undefined;
    }
    if (
      resolvedProvider instanceof AggregatedPerpsProvider &&
      resolvedProvider.getProviderIds().length <= 1
    ) {
      return undefined;
    }
    return { success: false, error: PERPS_ERROR_CODES.PROVIDER_ROUTE_REQUIRED };
  }

  /**
   * Resolve one routed order operation after any in-flight initialization.
   *
   * @param params - Routed operation context.
   * @param params.orderType - Order type, when the operation carries one.
   * @param params.providerId - Explicit provider route, when supplied.
   * @returns The initialized provider that owns the operation.
   */
  async #resolveRoutedOrderProvider(params: {
    orderType: OrderType | undefined;
    providerId: PerpsProviderType | undefined;
  }): Promise<PerpsProvider> {
    const { orderType, providerId } = params;
    const provider = await this.#getActiveProviderWhenReady();
    if (this.#hasConflictingProviderRoute(providerId, provider)) {
      throw new Error(
        orderType !== undefined && isStrategyOrderType(orderType)
          ? PERPS_ERROR_CODES.ORDER_STRATEGY_ROUTE_UNAVAILABLE
          : PERPS_ERROR_CODES.PROVIDER_NOT_FOUND,
      );
    }
    return provider;
  }

  /**
   * Place a new order
   * Thin delegation to TradingService
   *
   * @param params - The operation parameters.
   * @returns The order result with order ID and status.
   */
  async placeOrder(params: OrderParams): Promise<OrderResult> {
    const unroutedRefusal = this.#getUnroutedAggregatedWriteRefusal(
      params.providerId,
    );
    if (unroutedRefusal) {
      return unroutedRefusal;
    }

    let capturedParams: OrderParams;
    try {
      capturedParams = captureScaleOrderParams(params);
    } catch (error) {
      return {
        success: false,
        error: ensureError(error, 'PerpsController.captureScaleOrderParams')
          .message,
      };
    }
    const provider = await this.#resolveRoutedOrderProvider({
      orderType: capturedParams.orderType,
      providerId: capturedParams.providerId,
    });
    const resolvedRefusal = this.#getUnroutedAggregatedWriteRefusal(
      capturedParams.providerId,
      provider,
    );
    if (resolvedRefusal) {
      return resolvedRefusal;
    }
    this.#ensureTradingServiceDeps();

    // A waiting Chase's "open" report fires at its first rest, which can
    // land after an account or network switch. Ownership of the report is
    // captured now, so the report carries the initiating account and
    // network — or is skipped.
    const placementOwnership = {
      isTestnet: this.state.isTestnet,
      userAddress: getSelectedEvmAccountFromMessenger(
        this.messenger,
      )?.address.toLowerCase(),
    };

    const result = await this.#tradingService.placeOrder({
      provider,
      params: capturedParams,
      context: this.#createServiceContext('placeOrder', {
        saveTradeConfiguration: (
          symbol: string,
          leverage: number,
          providerId?: PerpsProviderType,
        ) => this.saveTradeConfiguration(symbol, leverage, providerId),
        // Margin type for analytics reads the open position, so the order
        // path needs the same position read the close paths already have.
        getPositions: () => this.getPositions(),
      }),
      reportOrderToDataLake: (dataLakeParams) =>
        this.reportOrderToDataLake(dataLakeParams, provider, {
          isTestnet: placementOwnership.isTestnet,
          ...(placementOwnership.userAddress === undefined
            ? {}
            : { userAddress: placementOwnership.userAddress }),
        }),
    });

    if (result.success) {
      this.clearPendingTradeConfiguration(
        capturedParams.symbol,
        capturedParams.providerId,
      );
    }

    return result;
  }

  /**
   * Edit an existing order
   * Thin delegation to TradingService
   *
   * @param params - The operation parameters.
   * @returns The updated order result with order ID and status.
   */
  async editOrder(params: EditOrderParams): Promise<OrderResult> {
    if (isStrategyOrderType(params.newOrder.orderType)) {
      return {
        success: false,
        error: PERPS_ERROR_CODES.ORDER_EDIT_STRATEGY_UNSUPPORTED,
      };
    }

    const unroutedRefusal = this.#getUnroutedAggregatedWriteRefusal(
      params.newOrder.providerId,
    );
    if (unroutedRefusal) {
      return unroutedRefusal;
    }

    const provider = await this.#resolveRoutedOrderProvider({
      orderType: params.newOrder.orderType,
      providerId: params.newOrder.providerId,
    });
    const resolvedRefusal = this.#getUnroutedAggregatedWriteRefusal(
      params.newOrder.providerId,
      provider,
    );
    if (resolvedRefusal) {
      return resolvedRefusal;
    }
    this.#ensureTradingServiceDeps();

    return this.#tradingService.editOrder({
      provider,
      params,
      context: this.#createServiceContext('editOrder', {
        getPositions: () => this.getPositions(),
      }),
    });
  }

  /**
   * Cancel an existing order
   *
   * @param params - The operation parameters.
   * @returns The cancellation result with status.
   */
  async cancelOrder(params: CancelOrderParams): Promise<CancelOrderResult> {
    // Live lists only take an ending in the context the cancel started in.
    const contextKey = this.#getOrderListContextKey();
    const unroutedRefusal = this.#getUnroutedAggregatedWriteRefusal(
      params.providerId,
    );
    if (unroutedRefusal) {
      return unroutedRefusal;
    }

    const provider = await this.#resolveRoutedOrderProvider({
      orderType: params.orderType,
      providerId: params.providerId,
    });
    const resolvedRefusal = this.#getUnroutedAggregatedWriteRefusal(
      params.providerId,
      provider,
    );
    if (resolvedRefusal) {
      return resolvedRefusal;
    }

    const result = await this.#tradingService.cancelOrder({
      provider,
      params,
      context: this.#createServiceContext('cancelOrder', {
        getPositions: () => this.getPositions(),
      }),
    });
    // A provider may resolve a plain child order ID to its chase, so the
    // ending is keyed by the chase handle, not by what the caller passed.
    const { chaseOrder } = result;
    if (
      result.success &&
      chaseOrder &&
      this.#getOrderListContextKey() === contextKey
    ) {
      const providerId = params.providerId ?? result.providerId;
      for (const listener of [...this.#chaseCancellationListeners]) {
        // A listener that throws must not undo the cancel or starve the rest.
        try {
          listener({ handle: chaseOrder.handle, providerId, chaseOrder });
        } catch (error) {
          this.#logError(
            ensureError(error, 'PerpsController.cancelOrder'),
            this.#getErrorContext('cancelOrder', {
              orderId: params.orderId,
            }),
          );
        }
      }
    }
    return result;
  }

  /**
   * Read venue-backed TWAP lifecycle records through the active provider.
   * Providers without native TWAP history return an empty list.
   *
   * @returns Current and terminal TWAP schedules with slice fills.
   */
  async getTwapOrders(): Promise<TwapOrder[]> {
    const provider = await this.#getActiveProviderWhenReady();
    return provider.getTwapOrders ? await provider.getTwapOrders() : [];
  }

  /**
   * Read the active provider's retained Chase lifecycle snapshots.
   * Providers without an emulated Chase implementation return an empty list.
   *
   * @returns Current Chase session snapshots.
   */
  async getChaseOrders(): Promise<ChaseOrder[]> {
    const provider = await this.#getActiveProviderWhenReady();
    return provider.getChaseOrders ? await provider.getChaseOrders() : [];
  }

  /**
   * Observe durable ownership for an exact Chase handle through one provider.
   * Starts no signing, transport, continuation, cancellation or durable writes.
   * Original owner/child IDs are observations, never permission for cleanup in
   * a different context. Providers without durable history report unsupported.
   *
   * @param input - Opaque handle, explicit route and optional original owner.
   * @returns Complete local child history, unsupported, or explicit absence.
   * @throws On corrupt storage or account/network/provider/lifetime changes.
   */
  async getChaseOrderOwnership(
    input: GetChaseOrderOwnershipParams,
  ): Promise<PerpsChaseOrderOwnership> {
    const params = {
      ...input,
      owner: input.owner ? { ...input.owner } : undefined,
    };
    if (!params.providerId || !params.handle) {
      throw new Error(
        'Chase ownership requires an exact handle and explicit provider',
      );
    }
    const issuedContext = this.#getActionContext();
    this.#reconcileSelectedTradingAddress();
    if (issuedContext !== this.#getActionContext()) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
    }
    const issuedGeneration = this.#lifecycleGeneration;
    const issuedAccountGeneration = this.#selectedAccountGeneration;
    const issuedInstance = this.activeProviderInstance;
    const assertCurrent = (): void => {
      if (
        issuedContext !== this.#getActionContext() ||
        issuedGeneration !== this.#lifecycleGeneration ||
        issuedAccountGeneration !== this.#selectedAccountGeneration ||
        (issuedInstance !== null &&
          this.activeProviderInstance !== issuedInstance)
      ) {
        throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
      }
    };
    let provider: PerpsProvider;
    try {
      provider = await this.#getActiveProviderWhenReady();
    } catch (error) {
      assertCurrent();
      throw error;
    }
    assertCurrent();
    if (
      this.state.activeProvider !== 'aggregated' &&
      params.providerId !== this.state.activeProvider
    ) {
      throw new Error(
        'Chase ownership provider does not match the active context',
      );
    }
    if (!provider.getChaseOrderOwnership) {
      return {
        status: 'unsupported',
        providerId: params.providerId,
        handle: params.handle,
        reason: 'Durable Chase ownership is unavailable for this provider',
      };
    }
    const ownership = await provider.getChaseOrderOwnership(params);
    assertCurrent();
    if (this.getActiveProviderOrNull() !== provider) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
    }
    return ownership;
  }

  /**
   * Reconcile one retained exact Chase cancellation without any new cancellation.
   * Unsupported providers are never routed to ordinary financial cancellation.
   *
   * @param input - Original handle, owner, child and transaction identity.
   * @returns Proven terminal state, unresolved cleanup or unsupported capability.
   * @throws On invalid ownership or stale provider/account/network lifetime.
   */
  async reconcileChaseOrderCancellation(
    input: ReconcileChaseOrderCancellationParams,
  ): Promise<ReconcileChaseOrderCancellationResult> {
    const params = {
      ...input,
      owner: { ...input.owner },
      cancellation: { ...input.cancellation },
    };
    if (
      !params.providerId ||
      !params.handle ||
      !params.clientOrderId ||
      params.owner.providerId !== params.providerId
    ) {
      throw new Error(
        'Chase cancellation reconciliation requires an exact handle, child and matching owner/provider',
      );
    }
    const issuedContext = this.#getActionContext();
    this.#reconcileSelectedTradingAddress();
    if (issuedContext !== this.#getActionContext()) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
    }
    const issuedGeneration = this.#lifecycleGeneration;
    const issuedAccountGeneration = this.#selectedAccountGeneration;
    const issuedInstance = this.activeProviderInstance;
    const assertCurrent = (): void => {
      if (
        issuedContext !== this.#getActionContext() ||
        issuedGeneration !== this.#lifecycleGeneration ||
        issuedAccountGeneration !== this.#selectedAccountGeneration ||
        (issuedInstance !== null &&
          this.activeProviderInstance !== issuedInstance)
      ) {
        throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
      }
    };
    let provider: PerpsProvider;
    try {
      provider = await this.#getActiveProviderWhenReady();
    } catch (error) {
      assertCurrent();
      throw error;
    }
    assertCurrent();
    if (
      this.state.activeProvider !== 'aggregated' &&
      params.providerId !== this.state.activeProvider
    ) {
      throw new Error(
        'Chase cancellation reconciliation provider does not match the active context',
      );
    }
    if (!provider.reconcileChaseOrderCancellation) {
      return {
        status: 'unsupported',
        providerId: params.providerId,
        handle: params.handle,
        reason:
          'Chase cancellation reconciliation is unavailable for this provider',
      };
    }
    const ownership = await provider.reconcileChaseOrderCancellation(params);
    assertCurrent();
    if (this.getActiveProviderOrNull() !== provider) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
    }
    return ownership;
  }

  /**
   * Stop Chase repricing for app backgrounding. HyperLiquid leaves current
   * children resting. The bounded Lighter probe attempts exact cancellation and
   * reports canceled or termination_pending rather than a resting status.
   *
   * @returns Chase snapshots after suspension.
   * @throws If an aggregated provider cannot suspend every active venue. Other
   * providers may already be suspended; callers can retry to reconcile them.
   */
  async suspendChaseOrders(): Promise<ChaseOrder[]> {
    const provider = await this.#getActiveProviderWhenReady();
    return provider.suspendChaseOrders
      ? await provider.suspendChaseOrders()
      : [];
  }

  /**
   * Cancel multiple orders in parallel
   * Batch version of cancelOrder() that cancels multiple orders simultaneously
   *
   * @param params - The operation parameters.
   * @returns Per-order results, plus `status`: `all`, `partial` or `none`.
   */
  async cancelOrders(
    params: CancelOrdersParams,
  ): Promise<WithBatchOperationStatus<CancelOrdersResult>> {
    const selection = resolveCancelSelection(params);
    const request = {
      ...params,
      ...(params.orders && {
        orders: params.orders.map((order) => ({ ...order })),
      }),
      ...(params.orderIds && { orderIds: params.orderIds.slice() }),
      ...(params.symbols && { symbols: params.symbols.slice() }),
    };
    const issuedContext = this.#getActionContext();
    const issuedGeneration = this.#lifecycleGeneration;
    const issuedAccountGeneration = this.#selectedAccountGeneration;
    const issuedProvider = this.activeProviderInstance;
    const assertCurrent = (provider = issuedProvider): void => {
      if (
        issuedContext !== this.#getActionContext() ||
        issuedGeneration !== this.#lifecycleGeneration ||
        issuedAccountGeneration !== this.#selectedAccountGeneration ||
        (provider !== null && this.activeProviderInstance !== provider)
      ) {
        throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
      }
    };

    let provider: PerpsProvider;
    try {
      provider = await this.#getActiveProviderWhenReady();
    } finally {
      assertCurrent();
    }
    const batchRoute = resolveBatchRoute(provider, request, selection);
    if (batchRoute.kind === 'refused') {
      return withBatchOperationStatus(batchRouteRefusal());
    }
    const providerId =
      batchRoute.kind === 'routed' ? batchRoute.providerId : undefined;

    if (
      selection.kind === 'orders' &&
      request.orders?.some((order) =>
        this.#hasConflictingProviderRoute(order.providerId, provider),
      )
    ) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
    }

    const result = await this.#tradingService.cancelOrders({
      provider,
      batchRoute,
      params: providerId === undefined ? request : { ...request, providerId },
      assertCurrent: () => assertCurrent(provider),
      context: this.#createServiceContext('cancelOrders', {
        getOpenOrders: (readParams) => {
          assertCurrent(provider);
          return this.getOpenOrders(readParams);
        },
        getPositions: () => this.getPositions(),
      }),
      withStreamPause: <TResult>(
        operation: () => Promise<TResult>,
        channels: string[],
      ) => this.#withStreamPause(operation, channels),
    });
    return withBatchOperationStatus(result);
  }

  /**
   * Close a position (partial or full)
   * Thin delegation to TradingService
   *
   * @param params - The operation parameters.
   * @returns The order result from the close position request.
   */
  async closePosition(params: ClosePositionParams): Promise<OrderResult> {
    const unroutedRefusal = this.#getUnroutedAggregatedWriteRefusal(
      params.providerId,
    );
    if (unroutedRefusal) {
      return unroutedRefusal;
    }

    const provider = await this.#resolveRoutedOrderProvider({
      orderType: params.orderType,
      providerId: params.providerId,
    });
    const resolvedRefusal = this.#getUnroutedAggregatedWriteRefusal(
      params.providerId,
      provider,
    );
    if (resolvedRefusal) {
      return resolvedRefusal;
    }
    this.#ensureTradingServiceDeps();

    return this.#tradingService.closePosition({
      provider,
      params,
      context: this.#createServiceContext('closePosition', {
        getPositions: () => this.getPositions(),
      }),
      reportOrderToDataLake: (dataLakeParams) =>
        this.reportOrderToDataLake(dataLakeParams, provider),
    });
  }

  /**
   * Close multiple positions in parallel
   * Batch version of closePosition() that closes multiple positions simultaneously
   *
   * @param params - The operation parameters.
   * @returns Per-position results, plus `status`: `all`, `partial` or `none`.
   */
  async closePositions(
    params: ClosePositionsParams,
  ): Promise<WithBatchOperationStatus<ClosePositionsResult>> {
    const request = {
      ...params,
      ...(params.symbols && { symbols: params.symbols.slice() }),
      ...(params.targets && {
        targets: params.targets.map((target) => ({ ...target })),
      }),
    };
    const selection = resolveCloseSelection(request);
    const provider = await this.#getActiveProviderWhenReady();
    const batchRoute = resolveBatchRoute(provider, request, selection);
    if (batchRoute.kind === 'refused') {
      return withBatchOperationStatus(batchRouteRefusal());
    }
    const providerId =
      batchRoute.kind === 'routed' ? batchRoute.providerId : undefined;
    this.#ensureTradingServiceDeps();

    const result = await this.#tradingService.closePositions({
      provider,
      batchRoute,
      params: providerId === undefined ? request : { ...request, providerId },
      context: this.#createServiceContext('closePositions', {
        getPositions: (readParams) => this.getPositions(readParams),
      }),
    });
    return withBatchOperationStatus(result);
  }

  /**
   * Update TP/SL for an existing position
   *
   * @param params - The operation parameters.
   * @returns The order result from the TP/SL update.
   */
  async updatePositionTPSL(
    params: UpdatePositionTPSLParams,
  ): Promise<OrderResult> {
    const unroutedRefusal = this.#getUnroutedAggregatedWriteRefusal(
      params.providerId,
    );
    if (unroutedRefusal) {
      return unroutedRefusal;
    }

    const provider = await this.#resolveRoutedOrderProvider({
      orderType: undefined,
      providerId: params.providerId,
    });
    const resolvedRefusal = this.#getUnroutedAggregatedWriteRefusal(
      params.providerId,
      provider,
    );
    if (resolvedRefusal) {
      return resolvedRefusal;
    }
    this.#ensureTradingServiceDeps();
    // A market leg uses the caller's tolerance, else the saved preference.
    const maxSlippageBps = params.maxSlippageBps ?? this.state.maxSlippageBps;

    return this.#tradingService.updatePositionTPSL({
      provider,
      params:
        maxSlippageBps === undefined ? params : { ...params, maxSlippageBps },
      context: this.#createServiceContext('updatePositionTPSL'),
    });
  }

  /**
   * Replace only the take profit or only the stop loss of an existing
   * position. The other leg is left as it is, and the new leg keeps protecting
   * the whole position. Providers that cannot do this reject with
   * `TPSL_LEG_REPLACE_UNSUPPORTED`.
   *
   * @param params - The leg, its new trigger price and optional limit price.
   * @returns The order result from the leg replacement.
   */
  async replacePositionTPSLLeg(
    params: ReplacePositionTPSLLegParams,
  ): Promise<OrderResult> {
    const unroutedRefusal = this.#getUnroutedAggregatedWriteRefusal(
      params.providerId,
    );
    if (unroutedRefusal) {
      return unroutedRefusal;
    }

    const provider = await this.#resolveRoutedOrderProvider({
      orderType: undefined,
      providerId: params.providerId,
    });
    const resolvedRefusal = this.#getUnroutedAggregatedWriteRefusal(
      params.providerId,
      provider,
    );
    if (resolvedRefusal) {
      return resolvedRefusal;
    }
    this.#ensureTradingServiceDeps();
    // A market leg uses the caller's tolerance, else the saved preference.
    const maxSlippageBps = params.maxSlippageBps ?? this.state.maxSlippageBps;

    return this.#tradingService.replacePositionTPSLLeg({
      provider,
      params:
        maxSlippageBps === undefined ? params : { ...params, maxSlippageBps },
      context: this.#createServiceContext('replacePositionTPSLLeg'),
    });
  }

  /**
   * Update margin for an existing position (add or remove)
   *
   * @param params - The operation parameters.
   * @returns The margin update result.
   */
  async updateMargin(params: UpdateMarginParams): Promise<MarginResult> {
    const unroutedRefusal = this.#getUnroutedAggregatedWriteRefusal(
      params.providerId,
    );
    if (unroutedRefusal) {
      return unroutedRefusal;
    }

    const provider = await this.#getActiveProviderWhenReady();
    const resolvedRefusal = this.#getUnroutedAggregatedWriteRefusal(
      params.providerId,
      provider,
    );
    if (resolvedRefusal) {
      return resolvedRefusal;
    }
    this.#ensureTradingServiceDeps();

    return this.#tradingService.updateMargin({
      provider,
      symbol: params.symbol,
      amount: params.amount,
      providerId: params.providerId,
      context: this.#createServiceContext('updateMargin'),
    });
  }

  /**
   * Flip position (reverse direction while keeping size and leverage)
   *
   * @param params - The operation parameters.
   * @returns The order result from the position flip.
   */
  async flipPosition(params: FlipPositionParams): Promise<OrderResult> {
    // The flip is executed as a placement against the position's venue, so the
    // position must carry one in aggregated mode.
    const unroutedRefusal = this.#getUnroutedAggregatedWriteRefusal(
      params.position.providerId,
    );
    if (unroutedRefusal) {
      return unroutedRefusal;
    }

    const provider = await this.#getActiveProviderWhenReady();
    const resolvedRefusal = this.#getUnroutedAggregatedWriteRefusal(
      params.position.providerId,
      provider,
    );
    if (resolvedRefusal) {
      return resolvedRefusal;
    }
    this.#ensureTradingServiceDeps();

    return this.#tradingService.flipPosition({
      provider,
      position: params.position,
      trackingData: params.trackingData,
      maxSlippageBps: this.state.maxSlippageBps,
      context: this.#createServiceContext('flipPosition'),
    });
  }

  /**
   * Whether a deposit transaction was dismissed by the user.
   * Those outcomes are expected and stay out of error reporting.
   *
   * @param errorMessage - Message from the transaction result.
   * @returns True when the message is a user cancellation.
   */
  #isUserCancelledDeposit(errorMessage: string): boolean {
    return (
      errorMessage.includes('User denied') ||
      errorMessage.includes('User rejected') ||
      errorMessage.includes('User cancelled') ||
      errorMessage.includes('User canceled')
    );
  }

  /**
   * Report a deposit failure that is not a user cancellation.
   * Preparation failures and post-confirmation transaction failures share
   * the financial deposit tags.
   *
   * @param error - The deposit error.
   * @param placeOrder - True for the deposit-and-order flow.
   */
  #logDepositFailure(error: Error, placeOrder: boolean): void {
    this.#logError(
      error,
      this.#getErrorContext(
        'depositWithConfirmation',
        { placeOrder },
        {
          operation: PERPS_ERROR_OPERATION.FinancialOperations,
          action: PERPS_ERROR_ACTION.FinancialDeposit,
        },
      ),
    );
  }

  /**
   * Simplified deposit method that prepares transaction for confirmation screen
   * No complex state tracking - just sets a loading flag
   *
   * @param params - Parameters for the deposit flow
   * @param params.amount - Optional deposit amount
   * @param params.placeOrder - If true, uses addTransaction instead of submit to avoid navigation
   * @returns An object containing a promise that resolves to the transaction hash.
   */
  async depositWithConfirmation(
    params: DepositWithConfirmationParams = {},
  ): Promise<{ result: Promise<string> }> {
    const { amount, placeOrder } = params;

    let currentDepositId: string | undefined;

    try {
      const provider = await this.#getActiveProviderWhenReady();
      const {
        transaction,
        assetChainId,
        currentDepositId: depositId,
        providerId: depositProviderId,
      } = await this.#depositService.prepareTransaction({
        provider,
        ...(params.providerId !== undefined && {
          providerId: params.providerId,
        }),
      });
      currentDepositId = depositId;

      // Get current account address via messenger (outside of update() for proper typing)
      const evmAccount = getSelectedEvmAccountFromMessenger(this.messenger);
      const accountAddress = evmAccount?.address ?? 'unknown';

      // Preparation resolves the venue from the route or executing provider,
      // independent of later active-provider changes.
      this.update((state) => {
        state.lastDepositResult = null;

        // Add deposit request to tracking
        const depositRequest = {
          id: currentDepositId ?? uuidv4(),
          timestamp: Date.now(),
          amount: amount ?? '0', // Use provided amount or default to '0'
          asset: USDC_SYMBOL,
          accountAddress, // Track which account initiated deposit
          ...(depositProviderId === undefined
            ? {}
            : { providerId: depositProviderId }),
          success: false, // Will be updated when transaction completes
          txHash: undefined,
          status: 'pending' as TransactionStatus,
          source: undefined,
          transactionId: undefined, // Will be set to depositId when available
        };

        state.depositRequests.unshift(depositRequest); // Add to beginning of array
      });

      const networkClientId = this.#findNetworkClientIdForChain(assetChainId);

      if (!networkClientId) {
        throw new Error(
          `No network client found for chain ${assetChainId}. Please add the network first.`,
        );
      }

      let result: Promise<string>;
      let transactionMeta: { id: string };
      let depositOrderResult: Promise<string> | null = null;

      const defaultTransactionOptions = {
        networkClientId,
        origin: ORIGIN_METAMASK,
        skipInitialGasEstimate: true,
      };

      this.#options.infrastructure.tracer.addBreadcrumb({
        category: 'perps',
        message: 'Deposit action started',
        level: 'info',
        data: {
          place_order_after_deposit: placeOrder === true,
        },
      });

      if (placeOrder) {
        // Use addTransaction to create transaction without navigating to confirmation screen
        const addResult = await this.#submitTransaction(transaction, {
          ...defaultTransactionOptions,
          type: 'perpsDepositAndOrder',
        });
        transactionMeta = addResult.transactionMeta;
        // Return transaction ID immediately (fire-and-forget for caller)
        result = Promise.resolve(transactionMeta.id);
        // Track deposit request lifecycle via the real transaction result
        depositOrderResult = addResult.result;
      } else {
        // submit shows the confirmation screen and returns a promise
        // The promise will resolve when transaction completes or reject if cancelled/failed
        const submitResult = await this.#submitTransaction(transaction, {
          ...defaultTransactionOptions,
          type: 'perpsDeposit',
        });
        result = submitResult.result;
        transactionMeta = submitResult.transactionMeta;
      }

      // Store the transaction ID and try to get amount from transaction
      this.update((state) => {
        state.lastDepositTransactionId = transactionMeta.id;
      });

      // Track the transaction lifecycle only when using submit (deposit-only flow)
      if (!placeOrder) {
        // At this point, the confirmation modal is shown to the user
        // The result promise will resolve/reject based on user action and transaction outcome

        // Track the transaction lifecycle
        // The result promise will resolve/reject based on user action and transaction outcome
        // Note: We intentionally don't set depositInProgress immediately to avoid
        // showing toasts before the user confirms the transaction

        // TODO: @abretonc7s Find a better way to trigger our custom toast notification then having to toggle the state
        // How to replace the system notifications?
        result
          .then((actualTxHash) => {
            // Transaction was successfully completed
            // Set depositInProgress to true temporarily to show success
            this.update((state) => {
              state.depositInProgress = true;
              state.lastDepositResult = {
                success: true,
                txHash: actualTxHash,
                amount: amount ?? '0',
                asset: USDC_SYMBOL, // Default asset for deposits
                timestamp: Date.now(),
                error: '',
              };

              // Update the deposit request by request ID to avoid race conditions
              if (state.depositRequests.length > 0) {
                const requestToUpdate = state.depositRequests.find(
                  (req) => req.id === currentDepositId,
                );
                if (requestToUpdate) {
                  // For deposits, we have a txHash immediately, so mark as completed
                  // (the transaction hash means the deposit was successful)
                  requestToUpdate.status = 'completed';
                  requestToUpdate.success = true;
                  requestToUpdate.txHash = actualTxHash;
                }
              }
            });

            // Clear depositInProgress after a short delay
            setTimeout(() => {
              this.update((state) => {
                state.depositInProgress = false;
                state.lastDepositTransactionId = null;
              });
            }, 100);

            return;
          })
          .catch((error) => {
            // Check if user denied/cancelled the transaction
            const depositError = ensureError(
              error,
              'PerpsController.initiateDeposit',
            );
            const errorMessage = depositError.message;
            const userCancelled = this.#isUserCancelledDeposit(errorMessage);

            if (userCancelled) {
              // User cancelled - clear any state, no toast
              this.update((state) => {
                state.depositInProgress = false;
                state.lastDepositTransactionId = null;
                // Don't set lastDepositResult - no toast needed

                // Mark deposit request as cancelled
                const requestToUpdate = state.depositRequests.find(
                  (req) => req.id === currentDepositId,
                );
                if (requestToUpdate) {
                  requestToUpdate.status = 'cancelled' as TransactionStatus;
                  requestToUpdate.success = false;
                }
              });
            } else {
              this.#logDepositFailure(depositError, false);
              // Transaction failed after confirmation - show error toast
              this.update((state) => {
                state.depositInProgress = false;
                state.lastDepositTransactionId = null;
                state.lastDepositResult = {
                  success: false,
                  error: errorMessage,
                  amount: amount ?? '0',
                  asset: USDC_SYMBOL, // Default asset for deposits
                  timestamp: Date.now(),
                  txHash: '',
                };

                // Update the deposit request by request ID to avoid race conditions
                if (state.depositRequests.length > 0) {
                  const requestToUpdate = state.depositRequests.find(
                    (req) => req.id === currentDepositId,
                  );
                  if (requestToUpdate) {
                    requestToUpdate.status = 'failed';
                    requestToUpdate.success = false;
                  }
                }
              });
            }
          });
      } else if (depositOrderResult) {
        // Track deposit request lifecycle for deposit+order flow
        depositOrderResult
          .then((actualTxHash) => {
            this.update((state) => {
              const requestToUpdate = state.depositRequests.find(
                (req) => req.id === currentDepositId,
              );
              if (requestToUpdate) {
                requestToUpdate.status = 'completed';
                requestToUpdate.success = true;
                requestToUpdate.txHash = actualTxHash;
              }
            });
            return;
          })
          .catch((error) => {
            const depositError = ensureError(
              error,
              'PerpsController.depositWithOrder',
            );
            const errorMessage = depositError.message;
            const isCancellation = this.#isUserCancelledDeposit(errorMessage);
            if (!isCancellation) {
              this.#logDepositFailure(depositError, true);
            }
            this.update((state) => {
              const requestToUpdate = state.depositRequests.find(
                (req) => req.id === currentDepositId,
              );
              if (requestToUpdate) {
                requestToUpdate.status = (
                  isCancellation ? 'cancelled' : 'failed'
                ) as TransactionStatus;
                requestToUpdate.success = false;
              }
            });
          });
      }

      return {
        result,
      };
    } catch (error) {
      // Check if user denied/cancelled the transaction
      const depositError = ensureError(
        error,
        'PerpsController.initiateDeposit',
      );
      const errorMessage = depositError.message;
      const userCancelled = this.#isUserCancelledDeposit(errorMessage);

      if (!userCancelled) {
        this.#logDepositFailure(depositError, placeOrder === true);
        // Only track actual errors, not user cancellations
        this.update((state) => {
          state.lastDepositTransactionId = null;
          // Note: lastDepositResult is already set in the catch block above

          // Mark deposit request as failed if one was created
          if (currentDepositId) {
            const request = state.depositRequests.find(
              (req) => req.id === currentDepositId,
            );
            if (request) {
              request.status = 'failed';
              request.success = false;
            }
          }
        });
      }
      throw error;
    }
  }

  /**
   * Same as depositWithConfirmation - prepares transaction for confirmation screen.
   *
   * @returns A promise that resolves to the string result.
   */
  async depositWithOrder(): Promise<{ result: Promise<string> }> {
    return this.depositWithConfirmation({ placeOrder: true });
  }

  /**
   * Clear the last deposit result after it has been shown to the user
   */
  clearDepositResult(): void {
    this.update((state) => {
      state.lastDepositResult = null;
    });
  }

  clearWithdrawResult(): void {
    this.update((state) => {
      state.lastWithdrawResult = null;
    });
  }

  /**
   * Update withdrawal request status when it completes, or remove it on failure.
   * This is called when a withdrawal is matched with a completed withdrawal from the API.
   * When status is `failed`, the request is removed from the queue (not retained).
   *
   * @param withdrawalId - The withdrawal transaction ID.
   * @param status - The current status.
   * @param txHash - The transaction hash.
   */
  updateWithdrawalStatus(
    withdrawalId: string,
    status: 'completed' | 'failed',
    txHash?: string,
  ): void {
    let withdrawalAmount: string | undefined;
    let shouldTrack = false;
    let found = false;

    this.update((state) => {
      const withdrawalIndex = state.withdrawalRequests.findIndex(
        (request) => request.id === withdrawalId,
      );

      if (withdrawalIndex >= 0) {
        found = true;
        const request = state.withdrawalRequests[withdrawalIndex];
        withdrawalAmount = request.amount;
        shouldTrack =
          withdrawalAmount !== undefined && request.status !== status;

        if (status === 'failed') {
          state.withdrawalRequests.splice(withdrawalIndex, 1);
          state.withdrawInProgress = state.withdrawalRequests.some(
            (req) => req.status === 'pending' || req.status === 'bridging',
          );
          state.withdrawalProgress = {
            progress: 0,
            lastUpdated: Date.now(),
            activeWithdrawalId: null,
          };
        } else {
          request.status = status;
          request.success = status === 'completed';
          if (txHash) {
            request.txHash = txHash;
          }

          // Clear withdrawal progress when withdrawal completes
          state.withdrawalProgress = {
            progress: 0,
            lastUpdated: Date.now(),
            activeWithdrawalId: null,
          };
        }
      }
    });

    if (shouldTrack && withdrawalAmount !== undefined) {
      this.#getMetrics().trackPerpsEvent(
        PerpsAnalyticsEvent.WithdrawalTransaction,
        {
          [PERPS_EVENT_PROPERTY.STATUS]:
            status === 'completed'
              ? PERPS_EVENT_VALUE.STATUS.COMPLETED
              : PERPS_EVENT_VALUE.STATUS.FAILED,
          [PERPS_EVENT_PROPERTY.WITHDRAWAL_AMOUNT]:
            Number.parseFloat(withdrawalAmount),
        },
      );
    }

    if (found) {
      this.#debugLog('PerpsController: Updated withdrawal status', {
        withdrawalId,
        status,
        txHash,
      });
    }
  }

  /**
   * Complete a specific withdrawal detected via transaction history polling (FIFO queue).
   * Called when a completed withdrawal appears in the transaction history matching a pending request.
   *
   * Uses FIFO matching: oldest pending withdrawal is matched with first completed withdrawal
   * in history that happened after its submission time.
   *
   * @param withdrawalRequestId - The ID of the pending withdrawal request to mark as complete.
   * @param completedWithdrawal - The completed withdrawal data from the history API.
   * @param completedWithdrawal.txHash - The on-chain transaction hash.
   * @param completedWithdrawal.amount - The withdrawal amount.
   * @param completedWithdrawal.timestamp - The completion timestamp from the history API.
   * @param completedWithdrawal.asset - The asset symbol (e.g. USDC).
   */
  completeWithdrawalFromHistory(
    withdrawalRequestId: string,
    completedWithdrawal: {
      txHash: string;
      amount: string;
      timestamp: number;
      asset?: string;
    },
  ): void {
    let didRemove = false;
    this.update((state) => {
      const requestIndex = state.withdrawalRequests.findIndex(
        (req) => req.id === withdrawalRequestId,
      );

      if (requestIndex === -1) {
        return;
      }

      didRemove = true;
      state.withdrawalRequests.splice(requestIndex, 1);

      // Update the FIFO guard. The timestamp is persisted for cross-restart
      // protection. The txHashes array (not persisted) accumulates within a
      // session to prevent re-matching direct completions and same-millisecond
      // API completions. It resets naturally on app restart.
      state.lastCompletedWithdrawalTimestamp = completedWithdrawal.timestamp;
      state.lastCompletedWithdrawalTxHashes.push(completedWithdrawal.txHash);

      const hasPendingWithdrawals = state.withdrawalRequests.some(
        (req) => req.status === 'pending' || req.status === 'bridging',
      );

      state.withdrawInProgress = hasPendingWithdrawals;

      if (!hasPendingWithdrawals) {
        state.withdrawalProgress = {
          progress: 0,
          lastUpdated: Date.now(),
          activeWithdrawalId: null,
        };
      }

      state.lastUpdateTimestamp = Date.now();
    });

    if (!didRemove) {
      return;
    }

    this.#debugLog(
      'PerpsController: Completed withdrawal from transaction history (FIFO)',
      {
        withdrawalRequestId,
        txHash: completedWithdrawal.txHash,
        amount: completedWithdrawal.amount,
      },
    );

    this.#getMetrics().trackPerpsEvent(
      PerpsAnalyticsEvent.WithdrawalTransaction,
      {
        [PERPS_EVENT_PROPERTY.STATUS]: PERPS_EVENT_VALUE.STATUS.COMPLETED,
        [PERPS_EVENT_PROPERTY.WITHDRAWAL_AMOUNT]: Number.parseFloat(
          completedWithdrawal.amount,
        ),
      },
    );
  }

  /**
   * Update withdrawal progress (persistent across navigation)
   *
   * @param progress - The progress indicator.
   * @param activeWithdrawalId - The active withdrawal ID.
   */
  updateWithdrawalProgress(
    progress: number,
    activeWithdrawalId: string | null = null,
  ): void {
    this.update((state) => {
      state.withdrawalProgress = {
        progress,
        lastUpdated: Date.now(),
        activeWithdrawalId,
      };
    });
  }

  /**
   * Get current withdrawal progress
   *
   * @returns The withdrawal progress, last update timestamp, and active withdrawal ID.
   */
  getWithdrawalProgress(): {
    progress: number;
    lastUpdated: number;
    activeWithdrawalId: string | null;
  } {
    return this.state.withdrawalProgress;
  }

  /**
   * Withdraw funds from trading account
   *
   * The withdrawal process varies by provider and may involve:
   * - Direct on-chain transfers
   * - Bridge operations
   * - Multi-step validation processes
   *
   * Check the specific provider documentation for detailed withdrawal flows.
   *
   * @param params Withdrawal parameters
   * @returns WithdrawResult with withdrawal ID and tracking info
   * @throws When no provider is initialized or the provider lifecycle changes
   * while waiting for it, or when the explicit `providerId` route conflicts
   * with the active direct provider (`PROVIDER_NOT_FOUND`). The aggregated-mode
   * refusals are returned as `{ success: false, error }` values rather than
   * thrown.
   */
  async withdraw(params: WithdrawParams): Promise<WithdrawResult> {
    const unroutedRefusal = this.#getUnroutedAggregatedWriteRefusal(
      params.providerId,
    );
    if (unroutedRefusal) {
      return unroutedRefusal;
    }

    const provider = await this.#getActiveProviderWhenReady();
    const resolvedRefusal = this.#getUnroutedAggregatedWriteRefusal(
      params.providerId,
      provider,
    );
    if (resolvedRefusal) {
      return resolvedRefusal;
    }

    if (this.#hasConflictingProviderRoute(params.providerId, provider)) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
    }

    return this.#accountService.withdraw({
      provider,
      params,
      context: this.#createServiceContext('withdraw'),
      refreshAccountState: async () => {
        await this.getAccountState({ source: 'post_withdrawal' });
      },
    });
  }

  /**
   * Send an L2 transfer from the user's Lighter account to another Lighter
   * account, as a provider that moves funds out of Lighter (for example a
   * Relay withdrawal) quotes it.
   *
   * Always goes through the Lighter provider, whichever provider is active,
   * as long as it is registered or is the active provider. Exposed as the
   * `PerpsController:submitLighterTransfer` messenger action.
   *
   * @param params - The transfer to sign and send. It fails when `eoa` is not
   * the selected wallet.
   * @returns Whether Lighter accepted the transfer.
   * @throws When no Lighter provider is available (`PROVIDER_NOT_FOUND`).
   */
  async submitLighterTransfer(
    params: LighterTransferParams,
  ): Promise<LighterTransferResult> {
    const activeProvider = await this.#getActiveProviderWhenReady();

    const provider = this.providers.get('lighter') ?? activeProvider;
    if (!isLighterTransferProvider(provider)) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
    }

    return await provider.submitTransfer(params);
  }

  /**
   * Build the calls and collateral descriptor for a deposit.
   *
   * @param params - Explicit provider route and confirmation inputs.
   * @returns The provider-owned result.
   */
  getDepositDescriptor(
    params: DepositDescriptorParams,
  ): PerpsDepositDescriptor {
    const provider = this.#selectRegisteredProvider(params.providerId);
    if (!provider.getDepositDescriptor) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
    }
    return provider.getDepositDescriptor(params);
  }

  /**
   * Build the collateral descriptor for a withdrawal.
   *
   * @param params - Explicit provider route and confirmation inputs.
   * @returns The provider-owned result.
   */
  getWithdrawRequiredAsset(
    params: WithdrawRequiredAssetParams,
  ): PerpsWithdrawRequiredAssetDescriptor {
    const provider = this.#selectRegisteredProvider(params.providerId);
    if (!provider.getWithdrawRequiredAsset) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
    }
    return provider.getWithdrawRequiredAsset(params);
  }

  /**
   * Update a deposit confirmation for a new amount.
   *
   * @param params - Explicit provider route and confirmation inputs.
   * @returns The provider-owned result.
   */
  updateDepositAmount(
    params: UpdateDepositAmountParams,
  ): PerpsDepositAmountUpdateResult {
    const provider = this.#selectRegisteredProvider(params.providerId);
    if (!provider.updateDepositAmount) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
    }
    return provider.updateDepositAmount(params);
  }

  /**
   * Check whether a confirmation creates a venue account.
   *
   * @param params - Explicit provider route and confirmation inputs.
   * @returns The provider-owned result.
   */
  isDepositAccountCreation(
    params: IsDepositAccountCreationParams,
  ): IsDepositAccountCreationResult {
    const provider = this.#selectRegisteredProvider(params.providerId);
    if (!provider.isDepositAccountCreation) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
    }
    return provider.isDepositAccountCreation(params);
  }

  /**
   * Calculate the maximum deposit for the available collateral.
   *
   * @param params - Explicit provider route and confirmation inputs.
   * @returns The provider-owned result.
   */
  getMaxDepositAmount(
    params: GetMaxDepositAmountParams,
  ): GetMaxDepositAmountResult {
    const provider = this.#selectRegisteredProvider(params.providerId);
    if (!provider.getMaxDepositAmount) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
    }
    return provider.getMaxDepositAmount(params);
  }

  /**
   * Get current positions
   * Thin delegation to MarketDataService
   *
   * For standalone mode, bypasses getActiveProvider() to allow position queries
   * without full perps initialization (e.g., for showing positions on token details page)
   *
   * @param params - The operation parameters.
   * @returns Array of open positions for the active provider.
   */
  async getPositions(params?: GetPositionsParams): Promise<Position[]> {
    // For standalone mode, access provider directly without initialization check
    // This allows discovery use cases (checking if user has positions) without full perps setup
    if (params?.standalone && params.userAddress) {
      // Use activeProviderInstance if available (respects provider abstraction)
      // Fallback to cached standalone provider for pre-initialization discovery
      // TODO: When adding new providers, consider a provider factory pattern
      const provider =
        this.activeProviderInstance ?? this.#getOrCreateStandaloneProvider();
      const operation = provider.getPositions(params);
      return provider === this.#standaloneProvider
        ? this.#trackStandaloneProviderOperation(provider, operation)
        : operation;
    }

    const provider = this.getActiveProvider();
    return this.#marketDataService.getPositions({
      provider,
      params,
      context: this.#createServiceContext('getPositions'),
    });
  }

  /**
   * Get historical user fills (trade executions)
   * Thin delegation to MarketDataService
   *
   * @param params - The operation parameters.
   * @param options - Optional call modifiers.
   * @param options.forceRefresh - Bypass the request-coalesce cache
   * end-to-end (user-initiated refresh).
   * @returns Array of historical trade executions (fills).
   */
  async getOrderFills(
    params?: GetOrderFillsParams,
    options?: { forceRefresh?: boolean },
  ): Promise<OrderFill[]> {
    const provider = this.getActiveProvider();
    return this.#marketDataService.getOrderFills({
      provider,
      params,
      context: this.#createServiceContext('getOrderFills'),
      forceRefresh: options?.forceRefresh,
    });
  }

  /**
   * List TP/SL protection changes the active provider parked for
   * explicit manual re-establishment. Providers without durable
   * settlement state return an empty list. Lighter includes previous-key and
   * pre-initialization journals for the selected wallet/account, waits for any
   * in-flight key selection and keeps failed-setup obligations visible. A
   * current-key update does not clear an earlier key's unfinished journal.
   *
   * @returns Pending manual-recovery entries.
   */
  async getPendingManualRecoveries(): Promise<PerpsPendingManualRecovery[]> {
    const provider = await this.#getActiveProviderWhenReady();
    if (!provider.getPendingManualRecoveries) {
      return [];
    }
    return provider.getPendingManualRecoveries();
  }

  /**
   * Review native attached lifecycle through provider-owned read authority.
   *
   * @returns Exact venue identities without financial replay or key registration.
   */
  async reviewAttachedOrderGroups(): Promise<AttachedOrderGroup[]> {
    const issuedContext = this.#getActionContext();
    const provider = await this.#getActiveProviderWhenReady();
    if (issuedContext !== this.#getActionContext()) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
    }
    const groups = (await provider.reviewAttachedOrderGroups?.()) ?? [];
    if (issuedContext !== this.#getActionContext()) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
    }
    return groups;
  }

  /**
   * List durable attached identities for the selected provider and account.
   *
   * @returns Stored intent without venue writes, signer setup or automatic replay.
   */
  async getAttachedOrderGroups(): Promise<AttachedOrderGroup[]> {
    const issuedContext = this.#getActionContext();
    const provider = await this.#getActiveProviderWhenReady();
    if (issuedContext !== this.#getActionContext()) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
    }
    const groups = (await provider.getAttachedOrderGroups?.()) ?? [];
    if (issuedContext !== this.#getActionContext()) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
    }
    return groups;
  }

  /**
   * READ-ONLY list of the active provider's recovered-dispatch outcomes
   * (previously ambiguous submissions later resolved). Providers without
   * durable dispatch state return an empty list. Lighter scans the bounded
   * local trading-slot range, including skipped keys, without signing or
   * changing quarantine. After controller initialization, this works before
   * Lighter signer initialization and after signer setup failure; an in-flight
   * selection settles first. Preserve opaque recovery IDs exactly. Raw pending
   * dispatches report unknown with acknowledgeable:false and cannot be cleared
   * by acknowledgment, including current-session in-flight submissions. Listing
   * starts no background reconciliation. A later financial action re-checks
   * authoritative state for all account slots before dispatch and remains
   * blocked while an obligation is unresolved.
   *
   * @returns Pending recovered-dispatch outcomes, with their original key slot
   * when supplied by the provider.
   */
  async getRecoveredDispatches(): Promise<PerpsRecoveredDispatch[]> {
    const provider = await this.#getActiveProviderWhenReady();
    if (!provider.getRecoveredDispatches) {
      return [];
    }
    return provider.getRecoveredDispatches();
  }

  /**
   * Execute an explicit successor for one selected durable protection obligation.
   *
   * @param params - Owning provider, opaque source ID and new protection intent.
   * @returns Settled, unresolved or unsupported recovery result.
   */
  async resolveRecoveryProtection(
    params: ResolveRecoveryProtectionParams,
  ): Promise<PerpsRecoveryProtectionResult> {
    const issuedContext = this.#getActionContext();
    const provider = await this.#getActiveProviderWhenReady();
    if (issuedContext !== this.#getActionContext()) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
    }
    if (this.state.activeProvider === 'aggregated' && !params.providerId) {
      throw new Error('Protection recovery requires an explicit provider');
    }
    if (
      params.providerId &&
      this.state.activeProvider !== 'aggregated' &&
      params.providerId !== this.state.activeProvider
    ) {
      throw new Error(
        'Protection recovery provider does not match the active context',
      );
    }
    const providerId = params.providerId ?? this.state.activeProvider;
    if (providerId === 'aggregated') {
      throw new Error('Protection recovery requires an explicit provider');
    }
    if (!provider.resolveRecoveryProtection) {
      return {
        status: 'unsupported',
        providerId,
        success: false,
        error: 'Selected protection recovery is unavailable for this provider',
      };
    }
    const traceId = uuidv4();
    this.#options.infrastructure.tracer.trace({
      name: PerpsTraceNames.UpdateTpsl,
      op: PerpsTraceOperations.PositionManagement,
      id: traceId,
      tags: { provider: providerId },
    });
    try {
      const result = await provider.resolveRecoveryProtection(params);
      if (issuedContext !== this.#getActionContext()) {
        throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
      }
      if (result.status === 'settled' && result.success) {
        this.update((state) => {
          state.lastUpdateTimestamp = Date.now();
        });
      }
      this.#options.infrastructure.tracer.addBreadcrumb({
        category: 'perps.recovery',
        message: 'Explicit protection recovery completed',
        level: result.status === 'settled' ? 'info' : 'warning',
        data: { providerId, status: result.status },
      });
      return result;
    } catch (error) {
      this.#logError(
        ensureError(error, 'PerpsController.resolveRecoveryProtection'),
        this.#getErrorContext('resolveRecoveryProtection'),
      );
      throw error;
    } finally {
      this.#options.infrastructure.tracer.endTrace({
        name: PerpsTraceNames.UpdateTpsl,
        id: traceId,
      });
    }
  }

  /**
   * Read durable Scale groups without placing or replaying any child.
   * @returns Groups belonging to the issuing controller context.
   */
  async getScaleOrderGroups(): Promise<ScaleOrderGroup[]> {
    const context = this.#getActionContext();
    const provider = await this.#getActiveProviderWhenReady();
    if (context !== this.#getActionContext()) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
    }
    const groups = (await provider.getScaleOrderGroups?.()) ?? [];
    if (context !== this.#getActionContext()) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
    }
    return groups;
  }

  /**
   * Reconcile durable Scale groups for an explicitly selected provider.
   * @param params - Issuing provider route.
   * @param params.providerId - Provider to review.
   * @returns Fresh durable groups; never replays placement.
   */
  async reviewScaleOrderGroups(
    params: { providerId?: PerpsProviderType } = {},
  ): Promise<ScaleOrderGroup[]> {
    const context = this.#getActionContext();
    const provider = await this.#getActiveProviderWhenReady();
    if (context !== this.#getActionContext()) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
    }
    if (this.state.activeProvider === 'aggregated' && !params.providerId) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
    }
    if (
      params.providerId &&
      this.state.activeProvider !== 'aggregated' &&
      params.providerId !== this.state.activeProvider
    ) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
    }
    if (!provider.reviewScaleOrderGroups) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE);
    }
    const groups = await provider.reviewScaleOrderGroups(params);
    if (context !== this.#getActionContext()) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
    }
    return groups;
  }

  /**
   * Review fresh venue positions and orders for one issuing provider context.
   * Auth signing may be required; registration and financial writes are forbidden.
   *
   * @param params - Owning provider route.
   * @param params.providerId - Explicit provider identifier.
   * @returns Strict venue review or honest unsupported capability.
   */
  async reviewRecoveryVenue(
    params: { providerId?: PerpsProviderType } = {},
  ): Promise<PerpsRecoveryVenueReview> {
    const issuedContext = this.#getActionContext();
    const provider = await this.#getActiveProviderWhenReady();
    if (issuedContext !== this.#getActionContext()) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
    }
    if (this.state.activeProvider === 'aggregated' && !params.providerId) {
      throw new Error('Recovery review requires an explicit provider');
    }
    if (
      params.providerId &&
      this.state.activeProvider !== 'aggregated' &&
      params.providerId !== this.state.activeProvider
    ) {
      throw new Error(
        'Recovery review provider does not match the active context',
      );
    }
    if (!provider.reviewRecoveryVenue) {
      const providerId = params.providerId ?? this.state.activeProvider;
      if (providerId === 'aggregated') {
        throw new Error('Recovery review requires an explicit provider');
      }
      return {
        status: 'unsupported',
        providerId,
        reason:
          'Authoritative recovery review is unavailable for this provider',
      };
    }
    const review = await provider.reviewRecoveryVenue(params);
    if (issuedContext !== this.#getActionContext()) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
    }
    return review;
  }

  /**
   * Explicit non-financial reconciliation with local persistence. Never signs,
   * retries or acknowledges dispatches. Unsupported providers return their local
   * listed state, or an empty list when neither capability is available.
   * Rejects account, network or provider changes while controller readiness,
   * reconciliation or fallback listing completes. Provider rejections propagate
   * unchanged.
   *
   * @returns Newly scoped pending and recovered dispatches.
   */
  async reconcileRecoveredDispatches(): Promise<PerpsRecoveredDispatch[]> {
    const issuedContext = this.#getActionContext();
    const provider = await this.#getActiveProviderWhenReady();
    if (this.#getActionContext() !== issuedContext) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
    }
    const dispatches = provider.reconcileRecoveredDispatches
      ? await provider.reconcileRecoveredDispatches()
      : ((await provider.getRecoveredDispatches?.()) ?? []);
    if (this.#getActionContext() !== issuedContext) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
    }
    return dispatches;
  }

  /**
   * Acknowledge ONE recovered-dispatch outcome by its stable id, after
   * refreshing venue state. Throws when the active provider has no
   * durable dispatch state or the id no longer matches. Lighter scopes IDs to
   * wallet/network/account/key and accepts legacy IDs only when unambiguous
   * across local account ledgers. Acknowledgment removes one stored outcome,
   * never an unresolved dispatch or a TP/SL journal, and authorizes no retry.
   * Rejects account, network, provider or lifecycle changes while readiness or
   * acknowledgment completes. A stale rejection after provider success does
   * not undo removal in the issuing account. Re-list outcomes before acting
   * again. Provider rejections propagate unchanged.
   *
   * @param recoveryId - Opaque stable id from {@link getRecoveredDispatches}.
   * @returns Resolves when the outcome is acknowledged.
   */
  async acknowledgeRecoveredDispatch(recoveryId: string): Promise<void> {
    const issuedContext = this.#getActionContext();
    const issuedGeneration = this.#lifecycleGeneration;
    const issuedInstance =
      this.isInitialized || this.isCurrentlyReinitializing()
        ? this.activeProviderInstance
        : null;
    const isIssuingLifetimeStale = (): boolean =>
      issuedGeneration !== this.#lifecycleGeneration ||
      issuedContext !== this.#getActionContext() ||
      (issuedInstance !== null &&
        this.getActiveProviderOrNull() !== issuedInstance);
    let provider: PerpsProvider;
    try {
      provider = await this.#getActiveProviderWhenReady();
    } catch (error) {
      if (isIssuingLifetimeStale()) {
        throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
      }
      throw error;
    }
    if (
      isIssuingLifetimeStale() ||
      this.getActiveProviderOrNull() !== provider
    ) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
    }
    if (!provider.acknowledgeRecoveredDispatch) {
      throw new Error(
        'The active perps provider has no recovered dispatches to acknowledge',
      );
    }
    await provider.acknowledgeRecoveredDispatch(recoveryId);
    if (
      isIssuingLifetimeStale() ||
      this.getActiveProviderOrNull() !== provider
    ) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
    }
  }

  /**
   * Get historical user orders (order lifecycle)
   * Thin delegation to MarketDataService
   *
   * @param params - The operation parameters.
   * @param options - Optional call modifiers.
   * @param options.forceRefresh - Bypass the request-coalesce cache
   * end-to-end (user-initiated refresh).
   * @returns Array of historical orders.
   */
  async getOrders(
    params?: GetOrdersParams,
    options?: { forceRefresh?: boolean },
  ): Promise<Order[]> {
    const provider = this.getActiveProvider();
    return this.#marketDataService.getOrders({
      provider,
      params,
      context: this.#createServiceContext('getOrders'),
      forceRefresh: options?.forceRefresh,
    });
  }

  /**
   * Get currently open orders (real-time status)
   * Thin delegation to MarketDataService
   *
   * For standalone mode, bypasses getActiveProvider() to allow open order queries
   * without full perps initialization (e.g., for background preloading)
   *
   * @param params - The operation parameters.
   * @returns A promise that resolves to the result.
   */
  async getOpenOrders(params?: GetOrdersParams): Promise<Order[]> {
    // For standalone mode, access provider directly without initialization check
    if (params?.standalone && params.userAddress) {
      const provider =
        this.activeProviderInstance ?? this.#getOrCreateStandaloneProvider();
      const operation = provider.getOpenOrders(params);
      return provider === this.#standaloneProvider
        ? this.#trackStandaloneProviderOperation(provider, operation)
        : operation;
    }

    const provider = this.getActiveProvider();
    return this.#marketDataService.getOpenOrders({
      provider,
      params,
      context: this.#createServiceContext('getOpenOrders'),
    });
  }

  /**
   * Get historical user funding history (funding payments)
   * Thin delegation to MarketDataService
   *
   * @param params - The operation parameters.
   * @param options - Optional call modifiers.
   * @param options.forceRefresh - Bypass the request-coalesce cache
   * end-to-end (user-initiated refresh).
   * @returns Array of historical funding payments.
   */
  async getFunding(
    params?: GetFundingParams,
    options?: { forceRefresh?: boolean },
  ): Promise<Funding[]> {
    const provider = this.getActiveProvider();
    return this.#marketDataService.getFunding({
      provider,
      params,
      context: this.#createServiceContext('getFunding'),
      forceRefresh: options?.forceRefresh,
    });
  }

  /**
   * Standalone reads without a route skip initialization so callers can discover funds by address.
   * With `providerId`, read only that registered venue without updating the home account snapshot.
   *
   * @param params - The operation parameters.
   * @returns A promise that resolves to the result.
   */
  async getAccountState(
    params?: ControllerGetAccountStateParams,
  ): Promise<AccountState> {
    if (params?.providerId !== undefined) {
      const issuedContext = this.#getActionContext();
      const { providerId, ...readParams } = params;
      const routedProvider = await this.#awaitProviderLifecycleThen(() =>
        this.#selectRegisteredProvider(providerId),
      );
      if (issuedContext !== this.#getActionContext()) {
        throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
      }
      const result = await this.#marketDataService.getAccountState({
        provider: routedProvider,
        params: readParams,
        context: this.#createServiceContext('getAccountState', {
          tracingContext: {
            provider: providerId,
            isTestnet: isProviderOnTestnet(providerId, this.state.isTestnet),
          },
          stateManager: undefined,
        }),
      });
      if (issuedContext !== this.#getActionContext()) {
        throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
      }
      return result;
    }

    // For standalone mode, access provider directly without initialization check
    // This allows discovery use cases (checking if user has perps funds) without full perps setup
    if (params?.standalone && params.userAddress) {
      // Use activeProviderInstance if available (respects provider abstraction)
      // Fallback to cached standalone provider for pre-initialization discovery
      const provider =
        this.activeProviderInstance ?? this.#getOrCreateStandaloneProvider();
      const operation = provider.getAccountState(params);
      return provider === this.#standaloneProvider
        ? this.#trackStandaloneProviderOperation(provider, operation)
        : operation;
    }

    const provider = this.getActiveProvider();
    const accountId = params?.accountId;
    const selectedAddress = this.#reconcileSelectedTradingAddress(accountId);
    const requestAddress =
      accountId === undefined
        ? selectedAddress
        : getCaipAccountAddress(accountId);
    const selectedAccountGeneration = this.#selectedAccountGeneration;
    return this.#marketDataService.getAccountState({
      provider,
      params,
      context: this.#createServiceContext('getAccountState', {
        accountDataContext: {
          // Match the live account data context. A combined snapshot is
          // current only while more than one venue is still registered: an
          // in-flight result from before a venue was removed must not replace
          // the remaining venue. A one-venue fallback (no `providerStates`)
          // is current only while the wrapper still has that single venue
          // and the result names it. After another venue recovers, that
          // in-flight fallback must not replace the combined snapshot, even
          // when it names the routing default. A direct-provider result is
          // matched against the active venue, so a response from a previous
          // venue is dropped when the route changed while it was in flight.
          isCurrent: (accountState) => {
            const currentAddress =
              this.#reconcileSelectedTradingAddress(accountId);
            if (
              requestAddress === undefined ||
              requestAddress !== currentAddress ||
              this.#selectedAccountGeneration !== selectedAccountGeneration
            ) {
              return false;
            }
            const active = this.activeProviderInstance;
            if (active instanceof AggregatedPerpsProvider) {
              const venueCount = active.getProviderIds().length;
              if (accountState.providerStates) {
                return venueCount > 1;
              }
              return (
                venueCount <= 1 &&
                (accountState.providerId === undefined ||
                  accountState.providerId === active.getWriteProviderId())
              );
            }
            if (accountState.providerStates) {
              return false;
            }
            return (
              accountState.providerId === undefined ||
              accountState.providerId === this.state.activeProvider
            );
          },
        },
      }),
    });
  }

  /**
   * Get historical portfolio data
   * Thin delegation to MarketDataService
   *
   * @param params - The operation parameters.
   * @returns The historical portfolio data points.
   */
  async getHistoricalPortfolio(
    params?: GetHistoricalPortfolioParams,
  ): Promise<HistoricalPortfolioResult> {
    const provider = this.getActiveProvider();
    return this.#marketDataService.getHistoricalPortfolio({
      provider,
      params,
      context: this.#createServiceContext('getHistoricalPortfolio'),
    });
  }

  /**
   * Get available markets with optional filtering
   * Thin delegation to MarketDataService
   *
   * For standalone mode, bypasses getActiveProvider() to allow market discovery
   * without full perps initialization (e.g., for discovery banners on spot screens)
   *
   * @param params - The operation parameters.
   * @returns Array of available markets matching the filter criteria.
   */
  async getMarkets(params?: GetMarketsParams): Promise<MarketInfo[]> {
    const isMarketAllowed = this.#buildMarketAllowedFilter();
    const context = this.#createGetMarketsContext();
    if (params?.standalone) {
      const provider =
        this.activeProviderInstance ?? this.#getOrCreateStandaloneProvider();
      const operation = this.#marketDataService.getMarkets({
        provider,
        params,
        context,
        isMarketAllowed,
      });
      return this.#filterListedVenues(
        await (provider === this.#standaloneProvider
          ? this.#trackStandaloneProviderOperation(provider, operation)
          : operation),
        (market) => market.name,
      );
    }

    const provider = this.getActiveProvider();
    return this.#filterListedVenues(
      await this.#marketDataService.getMarkets({
        provider,
        params,
        context,
        isMarketAllowed,
      }),
      (market) => market.name,
    );
  }

  /**
   * Drop markets from venues that access does not list, whatever their source
   * (snapshot, Terminal API, provider or cache). No-op while access is off.
   *
   * @param markets - Markets.
   * @param getSymbol - Reads a market's symbol (`dex:COIN` for HIP-3).
   * @returns Markets on listed venues.
   */
  #filterListedVenues<
    Market extends {
      providerId?: PerpsProviderType;
      marketSource?: string | null;
    },
  >(markets: Market[], getSymbol: (market: Market) => string): Market[] {
    if (!this.#perpsAccessFlagEnabled) {
      return markets;
    }
    const access = this.state.perpsAccess;
    if (!access) {
      return [];
    }
    const { activeProvider } = this.state;
    const defaultProviderId: PerpsProviderType =
      activeProvider === 'aggregated' ? 'hyperliquid' : activeProvider;
    return markets.filter(
      (market) =>
        findVenueAccess(
          access.venues,
          market.providerId ?? defaultProviderId,
          market.marketSource ?? parseAssetName(getSymbol(market)).dex,
        )?.listed === true,
    );
  }

  /**
   * Build the getMarkets context. The service reads
   * `terminalApi.globalSnapshotUrl` itself and uses this identity only when
   * that URL is set.
   *
   * @returns Service context for `MarketDataService.getMarkets`.
   */
  #createGetMarketsContext(): ServiceContext {
    const globalSnapshots = this.#buildGlobalSnapshotContexts();
    return this.#createServiceContext('getMarkets', {
      ...(globalSnapshots && { globalSnapshots }),
    });
  }

  /**
   * Get market data with prices (includes price, volume, 24h change).
   * Optionally filter by category, sort, and limit the results.
   *
   * For standalone mode, bypasses getActiveProvider() to allow market data queries
   * without full perps initialization (e.g., for background preloading on app start)
   *
   * @param params - The operation parameters.
   * @param params.standalone - Whether to use standalone mode.
   * @param params.categories - Filter to markets matching any of these categories.
   * @param params.sortBy - Sort results by this field.
   * @param params.direction - Sort direction (default: desc).
   * @param params.limit - Maximum number of results to return.
   * @returns A promise that resolves to the market data.
   */
  async getMarketDataWithPrices(
    params?: GetMarketDataWithPricesParams,
  ): Promise<PerpsMarketData[]> {
    const globalSnapshots = this.#buildGlobalSnapshotContexts();
    const context = this.#createServiceContext('getMarketDataWithPrices', {
      ...(globalSnapshots && { globalSnapshots }),
    });
    if (params?.standalone) {
      const provider =
        this.activeProviderInstance ?? this.#getOrCreateStandaloneProvider();
      const operation = this.#marketDataService.getMarketDataWithPrices({
        provider,
        params,
        context,
      });
      return this.#filterListedVenues(
        await (provider === this.#standaloneProvider
          ? this.#trackStandaloneProviderOperation(provider, operation)
          : operation),
        (market) => market.symbol,
      );
    }

    const provider = this.getActiveProvider();
    return this.#filterListedVenues(
      await this.#marketDataService.getMarketDataWithPrices({
        provider,
        params,
        context,
      }),
      (market) => market.symbol,
    );
  }

  /**
   * Capture the exact static identity each active provider needs to adopt its
   * atomic snapshot: the direct provider, or every registered venue in
   * aggregated mode. HyperLiquid with dynamic DEX discovery opts out and
   * keeps the provider path.
   *
   * @returns One snapshot identity with its race guard per provider, or
   * undefined when none applies.
   */
  #buildGlobalSnapshotContexts(): ServiceContext['globalSnapshots'] {
    if (!this.#isGlobalSnapshotConfigured()) {
      return undefined;
    }

    const { activeProvider, isTestnet, hip3ConfigVersion } = this.state;
    const isActive = (providerId: PerpsProviderType): boolean =>
      this.state.activeProvider === providerId ||
      (this.state.activeProvider === 'aggregated' &&
        this.providers.has(providerId));
    const isLighterSnapshotAllowed = (): boolean => {
      const { perpsAccess } = this.state;
      return (
        isActive('lighter') &&
        (!this.#perpsAccessFlagEnabled ||
          (perpsAccess !== null &&
            this.#isProviderPermittedByAccess(
              'lighter',
              typeof this.providers.get('lighter')?.setAccess === 'function',
            ) &&
            findVenueAccess(perpsAccess.venues, 'lighter', 'main')?.listed ===
              true))
      );
    };
    const contexts: NonNullable<ServiceContext['globalSnapshots']> = {};

    const hyperLiquidDexes = isActive('hyperliquid')
      ? this.#getStaticSnapshotDexes()
      : undefined;
    if (hyperLiquidDexes) {
      contexts.hyperliquid = {
        request: {
          provider: 'hyperliquid',
          network: isTestnet ? 'testnet' : 'mainnet',
          enabledDexes: hyperLiquidDexes,
        },
        isCurrent: (): boolean =>
          this.state.activeProvider === activeProvider &&
          this.state.isTestnet === isTestnet &&
          this.state.hip3ConfigVersion === hip3ConfigVersion &&
          isActive('hyperliquid') &&
          this.#getStaticSnapshotDexes()?.join(',') ===
            hyperLiquidDexes.join(','),
        isMarketAllowed: this.#buildMarketAllowedFilter(),
      };
    }
    if (isLighterSnapshotAllowed()) {
      contexts.lighter = {
        request: {
          provider: 'lighter',
          network: isProviderOnTestnet('lighter', isTestnet)
            ? 'testnet'
            : 'mainnet',
          enabledDexes: ['main'],
        },
        isCurrent: (): boolean =>
          this.state.activeProvider === activeProvider &&
          this.state.isTestnet === isTestnet &&
          isLighterSnapshotAllowed(),
        // Lighter keeps its provider's market list; the snapshot only adds
        // metadata to it, so there is no snapshot row to filter.
        isMarketAllowed: (): boolean => true,
      };
    }
    return contexts.hyperliquid || contexts.lighter ? contexts : undefined;
  }

  #isGlobalSnapshotConfigured(): boolean {
    const { terminalApi, terminalMarketService } = this.#options.infrastructure;
    return (
      Boolean(terminalApi?.globalSnapshotUrl) ||
      typeof terminalMarketService?.fetchGlobalSnapshot === 'function'
    );
  }

  /**
   * HyperLiquid DEXes of the market snapshot: the listed venues while access
   * is set, today's configured DEXes otherwise.
   *
   * @returns Sorted DEX ids, or undefined when no static snapshot applies.
   */
  #getStaticSnapshotDexes(): string[] | undefined {
    if (!this.#perpsAccessFlagEnabled) {
      return this.#getConfiguredHyperLiquidDexes();
    }
    const access = this.state.perpsAccess;
    if (!access) {
      return undefined;
    }
    const listed = getListedMarketSources(access, 'hyperliquid');
    return listed.length > 0 ? Array.from(new Set(listed)).sort() : undefined;
  }

  /**
   * HyperLiquid DEXes enabled by the HIP-3 configuration, `main` first.
   *
   * @returns DEX ids, or undefined when DEXes are discovered at runtime.
   */
  #getConfiguredHyperLiquidDexes(): string[] | undefined {
    if (!this.#hip3Enabled) {
      return ['main'];
    }
    if (this.state.isTestnet) {
      return TESTNET_HIP3_CONFIG.AutoDiscoverAll
        ? undefined
        : canonicalizeHyperLiquidDexes(TESTNET_HIP3_CONFIG.EnabledDexs);
    }
    if (MAINNET_HIP3_CONFIG.AutoDiscoverAll) {
      return undefined;
    }

    const dexes = new Set<string>();
    for (const pattern of this.#hip3AllowlistMarkets) {
      const colonIndex = pattern.indexOf(':');
      if (colonIndex <= 0) {
        if (/^[a-z][a-z0-9]*$/iu.test(pattern)) {
          dexes.add(pattern.toLowerCase());
          continue;
        }
        return undefined;
      }
      const dex = pattern.slice(0, colonIndex);
      if (dex && /^[a-z0-9][a-z0-9-]*$/u.test(dex)) {
        dexes.add(dex);
      } else {
        return undefined;
      }
    }
    return canonicalizeHyperLiquidDexes(dexes);
  }

  // ============================================================================
  // Market Data Preload (client-agnostic background caching)
  // ============================================================================

  /** State paths that the preload stateChange handler reads. */
  static readonly #preloadWatchedPaths = new Set([
    'isTestnet',
    'hip3ConfigVersion',
  ]);

  #preloadTimer: ReturnType<typeof setInterval> | null = null;

  /** Venues of each provider whose markets changed since a fresh read. */
  readonly #staleMarketMeta = new WeakMap<
    PerpsProvider,
    Set<PerpsProviderType | undefined>
  >();

  /** Fee rate reads to repeat when subscription benefits are invalidated. */
  readonly #feeRateRefreshers = new Set<() => void>();

  #preloadStartRequested = false;

  #isPreloading = false;

  #marketPreloadQueued = false;

  #isPreloadingUserData = false;

  #userPreloadQueued = false;

  #lifecycleGeneration = 0;

  // Observed wallet changes also fence round trips to the original address.
  #selectedAccountGeneration = 0;

  // Null records an explicit deselection while legacy selection catches up.
  #selectedTradingAddress: string | null | undefined;

  #hasUnverifiedAccountBalances: boolean;

  readonly #userSnapshotRequests = new Map<
    string,
    { provider: PerpsProvider; promise: Promise<PerpsUserDataSnapshot> }
  >();

  #preloadStateUnsubscribe: (() => void) | null = null;

  #accountChangeUnsubscribe: (() => void) | null = null;

  #previousIsTestnet: boolean | null = null;

  #previousHip3ConfigVersion: number | null = null;

  static readonly #preloadRefreshMs = 5 * 60 * 1000; // 5 min

  static readonly #preloadGuardMs = 30_000; // 30s debounce

  /**
   * Synchronously hydrate in-memory caches from disk-persisted snapshots.
   * Uses the sync MMKV API (~1ms) so data is available before any hook reads.
   * Falls back to no-op when getItemSync is not available (e.g. E2E).
   * All computed updates are applied in a single this.update() call to avoid
   * triggering state subscribers once per provider entry.
   */
  #hydrateCacheFromDiskSync(): void {
    const { marketUpdates, userUpdates, stats } = hydrateFromDiskSync(
      this.#options.infrastructure.diskCache,
      this.state.cachedMarketDataByProvider,
      this.state.cachedUserDataByProvider,
      PerpsController.#preloadGuardMs,
    );

    const hasMarketUpdates = Object.keys(marketUpdates).length > 0;
    const hasUserUpdates = Object.keys(userUpdates).length > 0;
    if (hasMarketUpdates || hasUserUpdates) {
      this.update((state) => {
        if (hasMarketUpdates) {
          Object.assign(state.cachedMarketDataByProvider, marketUpdates);
        }
        if (hasUserUpdates) {
          Object.assign(state.cachedUserDataByProvider, userUpdates);
        }
      });
    }

    this.#debugLog('PerpsController: Disk cache hydrated (sync)', {
      markets: stats.marketCount,
      positions: stats.userPositions,
      orders: stats.userOrders,
      duration_ms: stats.durationMs,
    });
  }

  /** Persist the latest selected-account snapshot for each provider/network. */
  #persistUserCacheToDisk(): void {
    const entries: DiskCacheUserEntry[] = [];

    for (const [cacheKey, entry] of Object.entries(
      this.state.cachedUserDataByProvider,
    )) {
      const [providerId, network] = cacheKey.split(':');
      if (
        !providerId ||
        (network !== 'mainnet' && network !== 'testnet') ||
        providerId === 'aggregated'
      ) {
        continue;
      }
      entries.push({
        providerNetworkKey: `${providerId}:${network}`,
        address: entry.address,
        positions: entry.positions,
        orders: entry.orders,
        accountState: entry.accountState,
        timestamp: entry.timestamp,
        ...(entry.hip3ConfigVersion !== undefined && {
          hip3ConfigVersion: entry.hip3ConfigVersion,
        }),
        ...(entry.dexes !== undefined && { dexes: entry.dexes }),
      });
    }

    this.#userDiskWrite = this.#userDiskWrite
      .then(() =>
        persistUserEntriesToDisk(
          this.#options.infrastructure.diskCache,
          entries,
        ),
      )
      .catch(() => {
        // Disk persistence is best-effort and must not block live data.
      });
  }

  /**
   * Start background market data preloading.
   * Fetches market data immediately and refreshes every 5 minutes.
   * Watches for isTestnet and hip3ConfigVersion changes to re-preload.
   */
  startMarketDataPreload(): void {
    this.#preloadStartRequested = true;
    if (this.#disconnectOperationPromise) {
      this.#debugLog(
        'PerpsController: Disconnect in progress, deferring market data preload',
      );
      return;
    }
    if (this.#preloadTimer) {
      this.#debugLog('PerpsController: Preload already started, skipping');
      return;
    }

    this.#debugLog('PerpsController: Starting market data preload');

    // Track current values for change detection
    this.#previousIsTestnet = this.state.isTestnet;
    this.#previousHip3ConfigVersion = this.state.hip3ConfigVersion;

    // Immediate preload
    this.#performMarketDataPreload().catch(() => {
      /* fire-and-forget */
    });
    this.#performUserDataPreload().catch(() => {
      /* fire-and-forget */
    });

    // Periodic refresh
    this.#preloadTimer = setInterval(() => {
      this.#performMarketDataPreload().catch(() => {
        /* fire-and-forget */
      });
      this.#performUserDataPreload().catch(() => {
        /* fire-and-forget */
      });
    }, PerpsController.#preloadRefreshMs);

    // Watch for isTestnet / hip3ConfigVersion changes
    const handler: StateChangeListener<PerpsControllerState> = (
      _state,
      patches,
    ) => {
      // Early-return when no watched field changed (skips ~46 unrelated updates)
      const hasRelevantChange = patches.some(
        (patch) =>
          typeof patch.path[0] === 'string' &&
          PerpsController.#preloadWatchedPaths.has(patch.path[0]),
      );
      if (!hasRelevantChange) {
        return;
      }

      const currentIsTestnet = this.state.isTestnet;
      const currentHip3Version = this.state.hip3ConfigVersion;

      const testnetChanged = currentIsTestnet !== this.#previousIsTestnet;
      const hip3Changed =
        currentHip3Version !== this.#previousHip3ConfigVersion;

      if (testnetChanged || hip3Changed) {
        this.#debugLog(
          'PerpsController: Network/config changed, re-preloading',
          {
            testnetChanged,
            hip3Changed,
            isTestnet: currentIsTestnet,
            hip3ConfigVersion: currentHip3Version,
          },
        );

        this.#previousIsTestnet = currentIsTestnet;
        this.#previousHip3ConfigVersion = currentHip3Version;

        // No need to clear user data cache — per-provider keys include the
        // network, so different networks don't collide. Re-preload will
        // populate the new key.

        this.#performMarketDataPreload().catch(() => {
          /* fire-and-forget */
        });
        this.#performUserDataPreload().catch(() => {
          /* fire-and-forget */
        });
      }
    };

    this.messenger.subscribe('PerpsController:stateChanged', handler);
    this.#preloadStateUnsubscribe = (): void => {
      this.messenger.unsubscribe('PerpsController:stateChanged', handler);
    };

    // Watch for selected account changes and selected account group changes.
    const accountChangeHandler = (): void => {
      const evmAccount = getSelectedEvmAccountFromMessenger(this.messenger);
      const currentAddress = evmAccount?.address ?? null;
      this.#debugLog('PerpsController: account cache selection', {
        address: currentAddress?.toLowerCase() ?? null,
        availableKeys: Object.keys(this.state.cachedUserDataByProvider).sort(),
      });

      // The address guard makes the previous entry unreadable immediately;
      // refresh replaces it under the existing provider/network key.
      if (currentAddress) {
        this.#performUserDataPreload().catch(() => {
          /* fire-and-forget */
        });
      }
    };
    this.messenger.subscribe(
      'AccountsController:selectedAccountChange',
      accountChangeHandler,
    );
    this.messenger.subscribe(
      'AccountTreeController:selectedAccountGroupChange',
      accountChangeHandler,
    );
    this.#accountChangeUnsubscribe = (): void => {
      this.messenger.unsubscribe(
        'AccountsController:selectedAccountChange',
        accountChangeHandler,
      );
      this.messenger.unsubscribe(
        'AccountTreeController:selectedAccountGroupChange',
        accountChangeHandler,
      );
    };
  }

  /**
   * Stop background market data preloading.
   */
  stopMarketDataPreload(): void {
    this.#debugLog('PerpsController: Stopping market data preload');
    this.#preloadStartRequested = false;
    if (this.#preloadTimer) {
      clearInterval(this.#preloadTimer);
      this.#preloadTimer = null;
    }
    if (this.#preloadStateUnsubscribe) {
      this.#preloadStateUnsubscribe();
      this.#preloadStateUnsubscribe = null;
    }
    if (this.#accountChangeUnsubscribe) {
      this.#accountChangeUnsubscribe();
      this.#accountChangeUnsubscribe = null;
    }
    this.#previousIsTestnet = null;
    this.#previousHip3ConfigVersion = null;
    this.#marketPreloadQueued = false;
    this.#userPreloadQueued = false;
    this.#cleanupStandaloneProvider().catch(() => {
      /* fire-and-forget to preserve sync signature */
    });
  }

  /**
   * Perform a single market data preload (best-effort, no throw).
   */
  async #performMarketDataPreload(): Promise<void> {
    if (this.#isPreloading) {
      this.#marketPreloadQueued = true;
      return;
    }

    // Skip preloading during provider/network reinitialisation.
    // The activeProviderInstance still points to the OLD network's provider
    // until init() completes, so fetching now would store stale data under
    // the NEW network's cache key.
    if (this.#isReinitializing) {
      return;
    }

    // Determine actual provider and cache key for debounce
    const actualProviderId = this.activeProviderInstance
      ? this.state.activeProvider // includes 'aggregated'
      : 'hyperliquid';
    const cacheKey = buildProviderCacheKey(
      actualProviderId,
      this.state.isTestnet,
    );
    const preloadContext = {
      activeProvider: this.state.activeProvider,
      isTestnet: this.state.isTestnet,
      hip3ConfigVersion: this.state.hip3ConfigVersion,
      lifecycleGeneration: this.#lifecycleGeneration,
    };
    const isCurrent = (): boolean =>
      this.#lifecycleGeneration === preloadContext.lifecycleGeneration &&
      this.state.activeProvider === preloadContext.activeProvider &&
      this.state.isTestnet === preloadContext.isTestnet &&
      this.state.hip3ConfigVersion === preloadContext.hip3ConfigVersion;
    const staticSnapshotDexes = this.#getStaticSnapshotDexes();

    const now = Date.now();
    const existingEntry = this.state.cachedMarketDataByProvider[cacheKey];
    if (
      existingEntry &&
      this.#isMarketCacheEntryCurrent(actualProviderId, existingEntry) &&
      now - existingEntry.timestamp < PerpsController.#preloadGuardMs &&
      (actualProviderId !== 'aggregated' ||
        this.#getCachedAggregateMarketRows() !== null)
    ) {
      return;
    }

    this.#isPreloading = true;
    const traceId = uuidv4();
    const preloadStart = performance.now();
    let traceData:
      | { success: boolean; marketCount?: number; error?: string }
      | undefined;

    try {
      this.#options.infrastructure.tracer.trace({
        name: PerpsTraceNames.MarketDataPreload,
        id: traceId,
        op: PerpsTraceOperations.Operation,
        tags: {
          provider: this.state.activeProvider,
          isTestnet: this.state.isTestnet,
        },
      });

      this.#debugLog('PerpsController: Fetching market data in background');
      this.#debugLog('PerpsController: rest_preload_start');
      const data = await this.getMarketDataWithPrices({ standalone: true });
      this.#debugLog('PerpsController: rest_preload_end', {
        duration_ms: Math.round(performance.now() - preloadStart),
        markets: data.length,
      });

      if (!isCurrent()) {
        traceData = {
          success: false,
          error: 'Global snapshot preload context changed',
        };
        this.#debugLog(
          'PerpsController: Discarding stale global snapshot preload',
        );
        return;
      }

      // Store under per-provider key(s)
      const ts = Date.now();
      // A slice made only of snapshot rows expires with its snapshot.
      const snapshotCacheIdentity = (
        rows: PerpsMarketData[],
      ): Pick<
        PerpsControllerState['cachedMarketDataByProvider'][string],
        'sourceExpiresAt' | 'hip3ConfigVersion' | 'dexes'
      > => {
        const sourceExpiries = rows.flatMap((market) =>
          market.dataSource === 'terminal-global-snapshot-mark' &&
          typeof market.sourceExpiresAt === 'number'
            ? [market.sourceExpiresAt]
            : [],
        );
        if (
          rows.length === 0 ||
          sourceExpiries.length !== rows.length ||
          !staticSnapshotDexes
        ) {
          return {};
        }
        return {
          sourceExpiresAt: Math.min(...sourceExpiries),
          hip3ConfigVersion: preloadContext.hip3ConfigVersion,
          dexes: staticSnapshotDexes,
        };
      };
      const marketDiskEntries: {
        providerNetworkKey: string;
        data: PerpsMarketData[];
        timestamp: number;
      }[] = [];
      if (!isCurrent()) {
        traceData = {
          success: false,
          error: 'Global snapshot preload context changed',
        };
        return;
      }
      if (
        this.state.activeProvider === 'aggregated' &&
        this.activeProviderInstance
      ) {
        // Split returned data by providerId and store each slice
        const fallbackProviderId = 'hyperliquid'; // default for items missing providerId
        const byProvider = new Map<string, PerpsMarketData[]>();
        for (const item of data) {
          const pid = item.providerId ?? fallbackProviderId;
          const existing = byProvider.get(pid);
          if (existing) {
            existing.push(item);
          } else {
            byProvider.set(pid, [item]);
          }
        }
        this.update((state) => {
          for (const [pid, slice] of byProvider) {
            const key = buildProviderCacheKey(pid, this.state.isTestnet);
            marketDiskEntries.push({
              providerNetworkKey: key,
              data: slice,
              timestamp: ts,
            });
            state.cachedMarketDataByProvider[key] = {
              data: slice,
              timestamp: ts,
              ...snapshotCacheIdentity(slice),
            };
          }
          // Write aggregated sentinel so the staleness guard sees it
          state.cachedMarketDataByProvider[cacheKey] = {
            data: [], // sentinel — real data is in per-provider keys
            timestamp: ts,
          };
        });
      } else {
        marketDiskEntries.push({
          providerNetworkKey: cacheKey,
          data,
          timestamp: ts,
        });
        this.update((state) => {
          state.cachedMarketDataByProvider[cacheKey] = {
            data,
            timestamp: ts,
            ...snapshotCacheIdentity(data),
          };
        });
      }

      persistMarketEntriesToDisk(
        this.#options.infrastructure.diskCache,
        marketDiskEntries,
      );

      this.#debugLog('PerpsController: Market data preloaded', {
        marketCount: data.length,
      });

      traceData = { success: true, marketCount: data.length };

      this.#options.infrastructure.tracer.setMeasurement(
        PerpsMeasurementName.PerpsMarketDataPreload,
        performance.now() - preloadStart,
        'millisecond',
        traceId,
      );
    } catch (error) {
      traceData = {
        success: false,
        error: ensureError(error, 'PerpsController.performMarketDataPreload')
          .message,
      };
      this.#logError(
        ensureError(error, 'PerpsController.performMarketDataPreload'),
        this.#getErrorContext(
          'performMarketDataPreload',
          {
            message: 'Background preload failed',
          },
          CONNECTION_ERROR_TAGS,
        ),
      );
    } finally {
      this.#options.infrastructure.tracer.endTrace({
        name: PerpsTraceNames.MarketDataPreload,
        id: traceId,
        data: traceData,
      });
      this.#isPreloading = false;
      if (this.#marketPreloadQueued && this.#preloadTimer) {
        this.#marketPreloadQueued = false;
        this.#performMarketDataPreload().catch(() => {
          // Background preload is best-effort.
        });
      }
    }
  }

  /**
   * Perform a single user data preload (best-effort, no throw).
   * Fetches positions, open orders, and account state via lightweight REST calls.
   */
  async #performUserDataPreload(): Promise<void> {
    if (this.#isPreloadingUserData) {
      this.#userPreloadQueued = true;
      return;
    }

    if (this.#isReinitializing) {
      return;
    }

    // Get current user address
    const evmAccount = getSelectedEvmAccountFromMessenger(this.messenger);
    if (!evmAccount?.address) {
      return;
    }

    const userAddress = evmAccount.address;
    const { activeProvider, isTestnet, hip3ConfigVersion } = this.state;
    const lifecycleGeneration = this.#lifecycleGeneration;
    const { activeProviderInstance } = this;
    const hyperliquidDexes = this.#getConfiguredHyperLiquidDexes();
    const isCurrent = (): boolean => {
      let currentAddress: string | undefined;
      try {
        currentAddress = getSelectedEvmAccountFromMessenger(
          this.messenger,
        )?.address;
      } catch {
        return false;
      }
      return (
        this.#lifecycleGeneration === lifecycleGeneration &&
        this.state.activeProvider === activeProvider &&
        this.activeProviderInstance === activeProviderInstance &&
        this.state.isTestnet === isTestnet &&
        this.state.hip3ConfigVersion === hip3ConfigVersion &&
        currentAddress?.toLowerCase() === userAddress.toLowerCase()
      );
    };

    // Determine actual provider (same logic as market preload)
    const actualProviderId = activeProviderInstance
      ? activeProvider // includes 'aggregated'
      : 'hyperliquid';
    const providerNetworkKey = buildProviderCacheKey(
      actualProviderId,
      isTestnet,
    );

    // Skip if cache is fresh and for same account
    const now = Date.now();
    const existingEntry =
      this.state.cachedUserDataByProvider[providerNetworkKey];
    const hasMatchingCache =
      existingEntry !== undefined &&
      this.#isUserCacheIdentityCurrent(
        actualProviderId,
        existingEntry,
        userAddress,
      );
    const cacheAgeMs = existingEntry ? now - existingEntry.timestamp : null;
    const websocketState = this.getWebSocketConnectionState();
    let selectedEntryKey: string | null = null;
    if (this.state.cachedUserDataByProvider[providerNetworkKey]) {
      selectedEntryKey = providerNetworkKey;
    }
    this.#debugLog('PerpsController: user cache preload decision', {
      requestedKey: providerNetworkKey,
      selectedEntryKey,
      availableKeys: Object.keys(this.state.cachedUserDataByProvider).sort(),
      hasMatchingCache,
      cacheAgeMs,
      websocketState,
    });
    if (
      existingEntry &&
      hasMatchingCache &&
      now - existingEntry.timestamp < PerpsController.#preloadGuardMs
    ) {
      return;
    }

    if (
      hasMatchingCache &&
      this.getWebSocketConnectionState() === WebSocketConnectionState.Connected
    ) {
      return;
    }

    this.#isPreloadingUserData = true;
    const traceId = uuidv4();
    const preloadStart = performance.now();
    let traceData:
      | {
          success: boolean;
          positionCount?: number;
          orderCount?: number;
          error?: string;
        }
      | undefined;
    const staleContextError = 'User data preload context changed';
    const discardStalePreload = (): boolean => {
      if (isCurrent()) {
        return false;
      }
      traceData = { success: false, error: staleContextError };
      this.#debugLog('PerpsController: Discarding stale user data preload');
      return true;
    };

    try {
      this.#options.infrastructure.tracer.trace({
        name: PerpsTraceNames.UserDataPreload,
        id: traceId,
        op: PerpsTraceOperations.Operation,
        tags: {
          provider: activeProvider,
          isTestnet,
        },
      });

      this.#debugLog('PerpsController: Fetching user data in background');

      if (activeProvider === 'hyperliquid') {
        const snapshot = await this.getUserDataSnapshot();
        if (discardStalePreload()) {
          return;
        }
        this.#debugLog('PerpsController: User data preloaded', {
          positionCount: snapshot.positions.length,
          orderCount: snapshot.orders.length,
          totalBalance: snapshot.accountState.totalBalance,
        });
        traceData = {
          success: true,
          positionCount: snapshot.positions.length,
          orderCount: snapshot.orders.length,
        };
        this.#options.infrastructure.tracer.setMeasurement(
          PerpsMeasurementName.PerpsUserDataPreload,
          performance.now() - preloadStart,
          'millisecond',
          traceId,
        );
        return;
      }

      const [positions, orders, accountState] = await Promise.all([
        this.getPositions({ standalone: true, userAddress }),
        this.getOpenOrders({ standalone: true, userAddress }),
        this.getAccountState({ standalone: true, userAddress }),
      ]);

      if (discardStalePreload()) {
        return;
      }

      if (activeProvider === 'aggregated' && activeProviderInstance) {
        // Split by providerId and write one cache entry per provider key
        // (mirrors the market-data preload pattern at ~line 2976)
        const ts = Date.now();
        type UserDataBucket = {
          positions: typeof positions;
          orders: typeof orders;
          accountState: typeof accountState | null;
        };
        const fallbackProviderId = 'hyperliquid'; // default for items missing providerId
        const byProvider = new Map<string, UserDataBucket>();

        const ensureBucket = (pid: string): UserDataBucket => {
          let bucket = byProvider.get(pid);
          if (!bucket) {
            bucket = { positions: [], orders: [], accountState: null };
            byProvider.set(pid, bucket);
          }
          return bucket;
        };

        for (const pos of positions) {
          ensureBucket(pos.providerId ?? fallbackProviderId).positions.push(
            pos,
          );
        }

        for (const order of orders) {
          ensureBucket(order.providerId ?? fallbackProviderId).orders.push(
            order,
          );
        }

        // AccountState — assign per-venue snapshots to their own buckets. An
        // aggregated result's combined total is venue-neutral and is never
        // stored in a venue bucket merely because the aggregate itself has no
        // providerId.
        if (accountState.providerStates) {
          for (const [pid, entry] of Object.entries(
            accountState.providerStates,
          )) {
            if (entry) {
              ensureBucket(pid).accountState =
                entry.status === 'available' ? entry.state : null;
            }
          }
        } else {
          ensureBucket(
            accountState.providerId ?? fallbackProviderId,
          ).accountState = accountState;
        }

        if (discardStalePreload()) {
          return;
        }
        this.update((state) => {
          for (const [pid, data] of byProvider) {
            const key = buildProviderCacheKey(pid, isTestnet);
            state.cachedUserDataByProvider[key] = {
              ...data,
              timestamp: ts,
              address: userAddress,
              ...(pid === 'hyperliquid' &&
                hyperliquidDexes && {
                  hip3ConfigVersion,
                  dexes: hyperliquidDexes,
                }),
            };
          }
          // Write aggregated sentinel so the staleness guard sees it
          state.cachedUserDataByProvider[providerNetworkKey] = {
            positions: [],
            orders: [],
            accountState: null,
            timestamp: ts,
            address: userAddress,
          };
        });

        this.#persistUserCacheToDisk();
      } else {
        // Single provider — store directly under its key
        const ts = Date.now();
        if (discardStalePreload()) {
          return;
        }
        this.update((state) => {
          state.cachedUserDataByProvider[providerNetworkKey] = {
            positions,
            orders,
            accountState,
            timestamp: ts,
            address: userAddress,
            ...(actualProviderId === 'hyperliquid' &&
              hyperliquidDexes && {
                hip3ConfigVersion,
                dexes: hyperliquidDexes,
              }),
          };
        });

        this.#persistUserCacheToDisk();
      }

      this.#debugLog('PerpsController: User data preloaded', {
        positionCount: positions.length,
        orderCount: orders.length,
        totalBalance: accountState.totalBalance,
      });

      traceData = {
        success: true,
        positionCount: positions.length,
        orderCount: orders.length,
      };

      this.#options.infrastructure.tracer.setMeasurement(
        PerpsMeasurementName.PerpsUserDataPreload,
        performance.now() - preloadStart,
        'millisecond',
        traceId,
      );
    } catch (error) {
      if (discardStalePreload()) {
        return;
      }
      traceData = {
        success: false,
        error: ensureError(error, 'PerpsController.performUserDataPreload')
          .message,
      };
      this.#logError(
        ensureError(error, 'PerpsController.performUserDataPreload'),
        this.#getErrorContext(
          'performUserDataPreload',
          {
            message: 'Background user data preload failed',
          },
          CONNECTION_ERROR_TAGS,
        ),
      );
    } finally {
      this.#options.infrastructure.tracer.endTrace({
        name: PerpsTraceNames.UserDataPreload,
        id: traceId,
        data: traceData,
      });
      this.#isPreloadingUserData = false;
      if (this.#userPreloadQueued && this.#preloadTimer) {
        this.#userPreloadQueued = false;
        this.#performUserDataPreload().catch(() => {
          // Background preload is best-effort.
        });
      }
    }
  }

  /**
   * Get list of available HIP-3 builder-deployed DEXs
   *
   * @param params - Optional parameters for filtering
   * @returns Array of DEX names
   */
  async getAvailableDexs(params?: GetAvailableDexsParams): Promise<string[]> {
    const provider = this.getActiveProvider();
    const context = this.#createServiceContext('getAvailableDexs');
    return this.#marketDataService.getAvailableDexs({
      provider,
      params,
      context,
    });
  }

  /**
   * Fetch historical candle data
   * Thin delegation to MarketDataService
   *
   * @param options - The configuration options.
   * @param options.symbol - The trading pair symbol.
   * @param options.interval - The candle interval period.
   * @param options.limit - Maximum number of items to fetch.
   * @param options.endTime - End timestamp in milliseconds.
   * @param options.providerId - Venue to read from in multi-provider mode.
   * @returns The historical candle data for the requested symbol and interval.
   */
  async fetchHistoricalCandles(options: {
    symbol: string;
    interval: CandlePeriod;
    limit?: number;
    endTime?: number;
    providerId?: PerpsProviderType;
  }): Promise<CandleData> {
    const { symbol, interval, limit = 100, endTime, providerId } = options;
    const provider = this.getActiveProvider();
    return this.#marketDataService.fetchHistoricalCandles({
      provider,
      symbol,
      interval,
      limit,
      endTime,
      providerId,
      context: this.#createServiceContext('fetchHistoricalCandles'),
    });
  }

  /**
   * Calculate liquidation price for a position
   * Uses provider-specific formulas based on protocol rules
   *
   * @param params - The operation parameters.
   * @returns A promise that resolves to the string result.
   */
  async calculateLiquidationPrice(
    params: LiquidationPriceParams,
  ): Promise<string> {
    const provider = this.getActiveProvider();
    const context = this.#createServiceContext('calculateLiquidationPrice');
    return this.#marketDataService.calculateLiquidationPrice({
      provider,
      params,
      context,
    });
  }

  /**
   * Project the position that would remain after a proposed order.
   * Margin and liquidation availability are independent: a missing liquidation
   * does not hide a valid margin projection. Hyperliquid projects Cross
   * positions against the account's Cross collateral.
   *
   * @param params - Live position plus the proposed order.
   * @returns Discriminated preview of the resulting position.
   */
  async previewPositionModify(
    params: PositionModifyPreviewParams,
  ): Promise<PositionModifyPreviewResult> {
    const provider = this.getActiveProvider();
    const context = this.#createServiceContext('previewPositionModify');
    return this.#marketDataService.previewPositionModify({
      provider,
      params,
      context,
    });
  }

  /**
   * Estimate the liquidation price of the Cross position an order would
   * leave: an opening, or an add, reduce or flip of the market's position.
   * Never rejects: `price`, `none` when no price liquidates it at the
   * account's collateral, or `unavailable` with a typed reason.
   *
   * @param params - The proposed Cross order.
   * @returns The typed estimate.
   */
  async estimateCrossLiquidation(
    params: EstimateCrossLiquidationParams,
  ): Promise<CrossLiquidationEstimate> {
    // Not initialized or reinitializing: no provider to ask. A direct-mode
    // route that names another venue would answer for the wrong venue.
    const provider = this.getActiveProviderOrNull();
    if (
      !provider ||
      this.#hasConflictingProviderRoute(params.providerId, provider)
    ) {
      return { status: 'unavailable', reason: 'provider' };
    }
    return this.#marketDataService.estimateCrossLiquidation({
      provider,
      params,
    });
  }

  /**
   * Calculate maintenance margin for a specific asset
   * Returns a percentage (e.g., 0.0125 for 1.25%)
   *
   * @param params - The operation parameters.
   * @returns A promise that resolves to the numeric result.
   */
  async calculateMaintenanceMargin(
    params: MaintenanceMarginParams,
  ): Promise<number> {
    const provider = this.getActiveProvider();
    const context = this.#createServiceContext('calculateMaintenanceMargin');
    return this.#marketDataService.calculateMaintenanceMargin({
      provider,
      params,
      context,
    });
  }

  /**
   * Get maximum leverage allowed for an asset
   *
   * @param asset - The asset identifier.
   * @param providerId - Optional provider route for aggregated markets.
   * @returns A promise that resolves to the numeric result.
   */
  async getMaxLeverage(
    asset: string,
    providerId?: PerpsProviderType,
  ): Promise<number> {
    const provider = this.getActiveProvider();
    const context = this.#createServiceContext('getMaxLeverage');
    return this.#marketDataService.getMaxLeverage({
      provider,
      asset,
      ...(providerId === undefined ? {} : { providerId }),
      context,
    });
  }

  /**
   * Validate order parameters according to protocol-specific rules
   *
   * @param params - The operation parameters.
   * @returns True if the condition is met.
   */
  async validateOrder(
    params: OrderParams,
  ): Promise<{ isValid: boolean; error?: string }> {
    let capturedParams: OrderParams;
    try {
      capturedParams = captureScaleOrderParams(params);
    } catch (error) {
      return {
        isValid: false,
        error: ensureError(error, 'PerpsController.captureScaleOrderParams')
          .message,
      };
    }
    const provider = await this.#resolveRoutedOrderProvider({
      orderType: capturedParams.orderType,
      providerId: capturedParams.providerId,
    });
    const context = this.#createServiceContext('validateOrder');
    return this.#marketDataService.validateOrder({
      provider,
      params: capturedParams,
      context,
    });
  }

  /**
   * Validate close position parameters according to protocol-specific rules
   *
   * @param params - The operation parameters.
   * @returns A promise that resolves to the result.
   */
  async validateClosePosition(
    params: ClosePositionParams,
  ): Promise<{ isValid: boolean; error?: string }> {
    const provider = await this.#resolveRoutedOrderProvider({
      orderType: params.orderType,
      providerId: params.providerId,
    });
    const context = this.#createServiceContext('validateClosePosition');
    return this.#marketDataService.validateClosePosition({
      provider,
      params,
      context,
    });
  }

  /**
   * Validate withdrawal parameters according to protocol-specific rules
   *
   * @param params - The operation parameters.
   * @returns True if the condition is met.
   */
  async validateWithdrawal(
    params: WithdrawParams,
  ): Promise<{ isValid: boolean; error?: string }> {
    const provider = this.getActiveProvider();
    return this.#accountService.validateWithdrawal({ provider, params });
  }

  /**
   * Get supported withdrawal routes - returns complete asset and routing information
   *
   * @returns Array of supported asset routes for withdrawals.
   */
  getWithdrawalRoutes(): AssetRoute[] {
    try {
      const provider = this.getActiveProvider();
      return this.#marketDataService.getWithdrawalRoutes({ provider });
    } catch (error) {
      this.#logError(
        ensureError(error, 'PerpsController.getWithdrawalRoutes'),
        this.#getErrorContext('getWithdrawalRoutes', undefined, {
          operation: PERPS_ERROR_OPERATION.FinancialOperations,
          action: PERPS_ERROR_ACTION.FinancialWithdrawal,
        }),
      );
      // Return empty array if provider is not available
      return [];
    }
  }

  /**
   * Set the transient UTM / discovery attribution context.
   * Replaces any previously set context. Held in-memory only — not persisted.
   *
   * @param context - The attribution context (UTM fields) to store.
   */
  setAttributionContext(context: PerpsAttributionContext): void {
    this.#attributionContext = { ...context };
  }

  /**
   * Get a copy of the current attribution context.
   *
   * @returns A shallow copy of the stored attribution context.
   */
  getAttributionContext(): PerpsAttributionContext {
    return { ...this.#attributionContext };
  }

  /**
   * Clear the stored attribution context.
   */
  clearAttributionContext(): void {
    this.#attributionContext = {};
  }

  /**
   * Merge the stored UTM attribution context into a set of analytics event
   * properties. Only defined UTM fields are added, mapped
   * to their canonical PERPS_EVENT_PROPERTY keys. Provided properties take
   * precedence and are never overwritten.
   *
   * @param properties - Base event properties to merge attribution into.
   * @returns A new properties object including any defined UTM keys.
   */
  mergeAttributionContext(
    properties: PerpsAnalyticsProperties = {},
  ): PerpsAnalyticsProperties {
    const utm: PerpsAnalyticsProperties = {};
    const context = this.#attributionContext;
    if (context.utmSource !== undefined) {
      utm[PERPS_EVENT_PROPERTY.UTM_SOURCE] = context.utmSource;
    }
    if (context.utmMedium !== undefined) {
      utm[PERPS_EVENT_PROPERTY.UTM_MEDIUM] = context.utmMedium;
    }
    if (context.utmCampaign !== undefined) {
      utm[PERPS_EVENT_PROPERTY.UTM_CAMPAIGN] = context.utmCampaign;
    }
    if (context.utmContent !== undefined) {
      utm[PERPS_EVENT_PROPERTY.UTM_CONTENT] = context.utmContent;
    }
    if (context.utmTerm !== undefined) {
      utm[PERPS_EVENT_PROPERTY.UTM_TERM] = context.utmTerm;
    }
    // Provided properties win over attribution context.
    return { ...utm, ...properties };
  }

  /**
   * Toggle between testnet and mainnet
   *
   * @returns The toggle result with success status and current network mode.
   */
  async toggleTestnet(): Promise<ToggleTestnetResult> {
    while (this.#disconnectOperationPromise) {
      await this.#disconnectOperationPromise;
    }

    // Prevent concurrent reinitializations
    if (this.isCurrentlyReinitializing()) {
      this.#debugLog(
        'PerpsController: Already reinitializing, skipping toggle',
        {
          timestamp: new Date().toISOString(),
        },
      );
      return {
        success: false,
        isTestnet: this.state.isTestnet,
        error: PERPS_ERROR_CODES.CLIENT_REINITIALIZING,
      };
    }

    const completeReinitialization = this.#beginReinitialization();
    const previousIsTestnet = this.state.isTestnet;

    try {
      const pendingInitialization = this.#initializationPromise;
      if (pendingInitialization) {
        await pendingInitialization;
      }

      await this.#cleanupStandaloneProvider();

      const previousNetwork = previousIsTestnet ? 'testnet' : 'mainnet';

      this.update((state) => {
        state.isTestnet = !state.isTestnet;
        state.effectiveProvider = null;
        // The previous network's balances are not observations of this one.
        state.perpsBalances = {};
        state.exchangeAccountStatuses = {};
      });

      const newNetwork = this.state.isTestnet ? 'testnet' : 'mainnet';

      this.#debugLog('PerpsController: Network toggle initiated', {
        from: previousNetwork,
        to: newNetwork,
        timestamp: new Date().toISOString(),
      });

      // Reset initialization state and reinitialize provider with new testnet setting
      this.isInitialized = false;
      this.#initializationPromise = null;
      await this.#initWithoutDisconnectWait();

      // Check if initialization actually succeeded — performInitialization()
      // does not throw on failure, it sets state to Failed and resolves.
      if (this.state.initializationState === InitializationState.Failed) {
        throw new Error(
          this.state.initializationError ??
            'Network toggle initialization failed',
        );
      }

      this.#debugLog('PerpsController: Network toggle completed', {
        newNetwork,
        isTestnet: this.state.isTestnet,
        timestamp: new Date().toISOString(),
      });

      return { success: true, isTestnet: this.state.isTestnet };
    } catch (error) {
      // Rollback isTestnet to previous value
      this.update((state) => {
        state.isTestnet = previousIsTestnet;
        state.effectiveProvider = null;
      });

      return {
        success: false,
        isTestnet: this.state.isTestnet,
        error: ensureError(error, 'PerpsController.toggleTestnet').message,
      };
    } finally {
      completeReinitialization();

      // Re-trigger preload now that reinit is complete and the
      // activeProviderInstance points to the correct network.
      // The state-change listener may have already fired during reinit
      // but was skipped due to the #isReinitializing guard.
      if (this.#preloadTimer) {
        this.#performMarketDataPreload().catch(() => {
          /* fire-and-forget */
        });
        this.#performUserDataPreload().catch(() => {
          /* fire-and-forget */
        });
      }
    }
  }

  /**
   * Switch to a different provider
   * Uses a full reinit approach: disconnect() → update state → init()
   * This ensures complete state reset including WebSocket connections and caches.
   *
   * @param providerId - The provider identifier.
   * @returns The switch result with success status and active provider.
   */
  async switchProvider(
    providerId: PerpsActiveProviderMode,
  ): Promise<SwitchProviderResult> {
    while (this.#disconnectOperationPromise) {
      await this.#disconnectOperationPromise;
    }

    // Prevent concurrent switches
    if (this.isCurrentlyReinitializing()) {
      return {
        success: false,
        providerId: this.state.activeProvider,
        error: PERPS_ERROR_CODES.CLIENT_REINITIALIZING,
      };
    }

    const completeReinitialization = this.#beginReinitialization();
    let previousProvider = this.state.activeProvider;
    const previousSelectionExplicit = this.state.hasExplicitProviderSelection;

    try {
      const pendingInitialization = this.#initializationPromise;
      if (pendingInitialization) {
        await pendingInitialization;
      }

      // A completed disconnect leaves no initialization promise to await. Rebuild
      // the provider registry before same-provider detection or route validation
      // so a successful switch always leaves a usable active provider.
      const needsInitialization =
        !this.isInitialized ||
        this.state.initializationState !== InitializationState.Initialized;
      if (needsInitialization) {
        await this.#initWithoutDisconnectWait();
        const initializationFailed =
          !this.isInitialized ||
          this.state.initializationState !== InitializationState.Initialized;
        if (initializationFailed) {
          throw new Error(
            this.state.initializationError ?? 'Provider initialization failed',
          );
        }
      }

      // Initialization may select a fallback provider. Read the effective
      // provider only after it settles so no-op detection and rollback both
      // use the state this switch is actually replacing.
      previousProvider = this.state.activeProvider;
      if (previousProvider === providerId) {
        // Selecting the current direct venue is still an explicit choice, so
        // record it even though no reinitialization is needed.
        if (
          providerId !== 'aggregated' &&
          !this.state.hasExplicitProviderSelection
        ) {
          this.update((state) => {
            state.hasExplicitProviderSelection = true;
          });
        }
        return { success: true, providerId };
      }

      // Validate provider only after a pending initialization has rebuilt the
      // registry. Otherwise a switch queued behind disconnect can observe the
      // intentionally empty teardown state.
      const isValidProvider =
        providerId === 'aggregated'
          ? this.#getMultiProviderModeEnabled() !== false
          : this.providers.has(providerId);

      if (!isValidProvider) {
        let reason = '';
        if (
          providerId !== 'aggregated' &&
          this.#providersExcludedByAccess.has(providerId)
        ) {
          reason = ': not permitted by perps access';
        } else if (providerId === 'lighter' && this.#lighterLoadError) {
          reason = `: ${this.#lighterLoadError}`;
        }
        return {
          success: false,
          providerId: this.state.activeProvider,
          error: `Provider ${providerId} not available${reason}`,
        };
      }

      await this.#cleanupStandaloneProvider();

      this.#debugLog('PerpsController: Provider switch initiated', {
        from: previousProvider,
        to: providerId,
        timestamp: new Date().toISOString(),
      });

      // Provider disconnect is handled by performInitialization() during
      // reinitialization.

      // Update state with new provider (market data cache preserved per-provider)
      this.update((state) => {
        state.activeProvider = providerId;
        // Publish the new selection and invalidate its old live route together.
        state.effectiveProvider = null;
        // Record whether this is an explicit direct selection so a later
        // network toggle or disconnect/init does not migrate it away.
        state.hasExplicitProviderSelection = providerId !== 'aggregated';
        state.accountState = null;
        // The new selection streams a different venue set: persisted entries
        // from the previous topology must not keep looking live.
        state.perpsBalances = {};
        state.exchangeAccountStatuses = {};
        state.initializationState = InitializationState.Uninitialized;
      });

      // Reset initialization state and reinitialize
      this.isInitialized = false;
      this.#initializationPromise = null;
      await this.#initWithoutDisconnectWait();

      // Check if initialization actually succeeded — performInitialization()
      // does not throw on failure, it sets state to Failed and resolves.
      if (this.state.initializationState === InitializationState.Failed) {
        throw new Error(
          this.state.initializationError ?? 'Provider initialization failed',
        );
      }

      // The kill switch may have restored a direct mode while initialization
      // was pending. Do not report the requested aggregated mode as active.
      if (
        providerId === 'aggregated' &&
        this.state.activeProvider !== 'aggregated'
      ) {
        return {
          success: false,
          providerId: this.state.activeProvider,
          error: 'Provider aggregated not available',
        };
      }

      this.#debugLog('PerpsController: Provider switch completed', {
        providerId,
        timestamp: new Date().toISOString(),
      });

      return { success: true, providerId };
    } catch (error) {
      // Rollback state to previous provider
      this.update((state) => {
        state.activeProvider = previousProvider;
        state.effectiveProvider = null;
        state.hasExplicitProviderSelection = previousSelectionExplicit;
      });

      this.#logError(
        ensureError(error, 'PerpsController.switchProvider'),
        this.#getErrorContext(
          'switchProvider',
          { providerId },
          CONNECTION_ERROR_TAGS,
        ),
      );

      // Attempt to reinitialize the previous provider via init(),
      // which handles all provider modes including 'aggregated'.
      try {
        this.isInitialized = false;
        this.#initializationPromise = null;
        await this.#initWithoutDisconnectWait();

        this.#debugLog(
          'PerpsController: Rollback to previous provider succeeded',
          {
            previousProvider,
            timestamp: new Date().toISOString(),
          },
        );
      } catch (reinitError) {
        // Reinit also failed — mark as failed
        this.update((state) => {
          state.initializationState = InitializationState.Failed;
        });
        this.#logError(
          ensureError(reinitError, 'PerpsController.switchProvider.rollback'),
          this.#getErrorContext(
            'switchProvider.rollback',
            {
              previousProvider,
            },
            CONNECTION_ERROR_TAGS,
          ),
        );
      }

      return {
        success: false,
        providerId: previousProvider,
        error:
          error instanceof Error
            ? error.message
            : PERPS_ERROR_CODES.UNKNOWN_ERROR,
      };
    } finally {
      completeReinitialization();

      // Re-trigger preload now that reinit is complete.
      if (this.#preloadTimer) {
        this.#performMarketDataPreload().catch(() => {
          /* fire-and-forget */
        });
        this.#performUserDataPreload().catch(() => {
          /* fire-and-forget */
        });
      }
    }
  }

  /**
   * Set the default provider used by aggregated-mode routing.
   *
   * Persists the choice and, when the active provider is the aggregated
   * wrapper, updates its routing default in place. Unlike `switchProvider`
   * this never re-initializes the controller or reconnects provider transports:
   * default-routed streams move, but both venues stay connected and per-venue
   * writes are unaffected.
   *
   * @param providerId - The provider to use as the aggregated default.
   * @returns The result with the new default provider.
   */
  setDefaultProvider(providerId: PerpsProviderType): SetDefaultProviderResult {
    // Runtime hardening for JS callers: the value reaches persisted state and
    // the provider registry, so it must be a known direct venue.
    if (!isPerpsProviderType(providerId)) {
      return {
        success: false,
        defaultProvider: this.state.defaultProvider,
        error: PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE,
      };
    }

    // Before initialization the provider registry is empty; accept the
    // choice so it is persisted and used once providers are created.
    if (this.providers.size > 0 && !this.providers.has(providerId)) {
      return {
        success: false,
        defaultProvider: this.state.defaultProvider,
        error: PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE,
      };
    }

    // During reinitialization the instance may still be the previous wrapper.
    // Persist the preference, but let provider assignment publish the new route.
    const aggregatedProvider =
      this.state.activeProvider === 'aggregated' &&
      this.state.effectiveProvider !== null &&
      this.activeProviderInstance instanceof AggregatedPerpsProvider
        ? this.activeProviderInstance
        : null;
    const defaultChanged =
      (aggregatedProvider?.getWriteProviderId() ??
        this.state.defaultProvider) !== providerId;

    this.update((state) => {
      state.defaultProvider = providerId;
      state.hasExplicitDefaultProviderSelection = true;
      if (aggregatedProvider) {
        state.effectiveProvider = providerId;
      }
      // A single-venue snapshot (for example a one-venue fallback read) was
      // tied to the previous default route: drop it until matching data
      // arrives. An aggregate snapshot spans every venue and stays valid
      // across a routing-default change, so it is kept.
      if (
        defaultChanged &&
        aggregatedProvider &&
        state.accountState &&
        !state.accountState.providerStates
      ) {
        state.accountState = null;
      }
    });

    // Keep the live aggregated wrapper's routing in sync without any
    // re-initialization or reconnection. Default-routed streams move to the
    // new venue with it.
    if (aggregatedProvider) {
      this.#rebindStreams({
        defaultProvider: providerId,
        onStopped: () => aggregatedProvider.setDefaultProvider(providerId),
      });
    }

    this.#debugLog('PerpsController: Default provider updated', {
      defaultProvider: providerId,
      activeProvider: this.state.activeProvider,
    });

    return { success: true, defaultProvider: providerId };
  }

  /**
   * Get current network (mainnet/testnet)
   *
   * @returns Either 'mainnet' or 'testnet' based on the current configuration.
   */
  getCurrentNetwork(): 'mainnet' | 'testnet' {
    return this.state.isTestnet ? 'testnet' : 'mainnet';
  }

  /**
   * Get the ordered list of all market categories for HIP-3 markets.
   * Returns a stable, explicitly ordered array so the UI can render
   * category filter tabs without deriving order from config insertion.
   *
   * @returns Ordered array of {@link MarketTypeFilter} values. Does not include the 'all' or 'new' sentinels — those are separate UI controls.
   */
  getMarketCategories(): MarketTypeFilter[] {
    return MARKET_CATEGORIES;
  }

  /**
   * Get the current WebSocket connection state from the active provider.
   * Used by the UI to monitor connection health and show notifications.
   *
   * @returns The current WebSocket connection state, or DISCONNECTED if not supported
   */
  getWebSocketConnectionState(): WebSocketConnectionState {
    try {
      const provider = this.getActiveProvider();
      if (provider.getWebSocketConnectionState) {
        return provider.getWebSocketConnectionState();
      }
      // Fallback for providers that don't support this method
      return WebSocketConnectionState.Disconnected;
    } catch {
      // If no provider is active, return disconnected
      return WebSocketConnectionState.Disconnected;
    }
  }

  /**
   * Subscribe to WebSocket connection state changes from the active provider.
   * The listener will be called immediately with the current state and whenever the state changes.
   *
   * @param listener - Callback function that receives the new connection state and reconnection attempt
   * @returns Unsubscribe function to remove the listener, or no-op if not supported
   */
  subscribeToConnectionState(
    listener: (
      state: WebSocketConnectionState,
      reconnectionAttempt: number,
    ) => void,
  ): () => void {
    try {
      const provider = this.getActiveProvider();
      if (provider.subscribeToConnectionState) {
        return this.#trackProviderSubscription(provider, (nextProvider) => {
          if (nextProvider.subscribeToConnectionState) {
            return nextProvider.subscribeToConnectionState(listener);
          }
          listener(
            nextProvider.getWebSocketConnectionState?.() ??
              WebSocketConnectionState.Disconnected,
            0,
          );
          return () => undefined;
        });
      }
      // Fallback: immediately call with current state and return no-op unsubscribe
      listener(this.getWebSocketConnectionState(), 0);
      return () => {
        // No-op
      };
    } catch {
      // If no provider is active, call with disconnected and return no-op
      listener(WebSocketConnectionState.Disconnected, 0);
      return () => {
        // No-op
      };
    }
  }

  /**
   * Get one provider's health, in any mode: aggregated mode reports each
   * venue separately, so a Lighter outage never reads as HyperLiquid's.
   *
   * @param providerId - Provider to report on.
   * @returns Its health; `unavailable` when it is not registered.
   */
  getProviderHealth(providerId: PerpsProviderType): PerpsProviderHealth {
    return getProviderHealthOf(providerId, this.providers.get(providerId));
  }

  /**
   * Watch one provider's health. The callback receives the current value at
   * once, then each change. In an aggregated session a controller
   * re-initialization rebinds it to the replacement provider; otherwise
   * callers resubscribe after re-initialization, as with other streams.
   *
   * @param params - Provider to watch and the callback.
   * @param params.providerId - Provider to watch.
   * @param params.callback - Receives each health snapshot.
   * @returns Cleanup function.
   */
  subscribeToProviderHealth({
    providerId,
    callback,
  }: SubscribeProviderHealthParams): () => void {
    const open = (): (() => void) =>
      subscribeToProviderHealthOf(
        providerId,
        this.providers.get(providerId),
        callback,
      );
    if (!this.activeProviderInstance) {
      return open();
    }
    return this.#trackProviderSubscription(this.activeProviderInstance, open);
  }

  /**
   * Manually trigger a WebSocket reconnection attempt.
   * Used by the UI retry button when connection is lost.
   */
  async reconnect(): Promise<void> {
    this.#debugLog('[PerpsController] reconnect() called');
    try {
      const provider = this.getActiveProvider();
      if (provider.reconnect) {
        this.#debugLog('[PerpsController] Delegating to provider.reconnect()');
        await provider.reconnect();
        this.#debugLog('[PerpsController] provider.reconnect() completed');
      } else {
        this.#debugLog(
          '[PerpsController] Provider does not support reconnect()',
        );
      }
    } catch (error) {
      this.#logError(
        ensureError(error, 'PerpsController.reconnect'),
        this.#getErrorContext(
          'reconnect',
          {
            operation: 'websocket_reconnect',
          },
          CONNECTION_ERROR_TAGS,
        ),
      );
    }
  }

  /**
   * Remember aggregated-session subscriptions for automatic rollback only.
   * Direct-session and caller-driven reconnect semantics remain unchanged.
   *
   * @param provider - Initially active provider.
   * @param open - Opens this subscription on a provider.
   * @returns Cleanup that always removes the current binding.
   */
  #trackProviderSubscription(
    provider: PerpsProvider,
    open: (provider: PerpsProvider) => () => void,
  ): () => void {
    if (
      provider.protocolId !== 'aggregated' ||
      this.#openingChannelSources > 0
    ) {
      return open(provider);
    }
    const subscription: RebindableProviderSubscription = {
      open,
      unsubscribe: open(provider),
    };
    this.#providerSubscriptions.add(subscription);
    return () => {
      if (!this.#providerSubscriptions.delete(subscription)) {
        return;
      }
      const { unsubscribe } = subscription;
      subscription.unsubscribe = (): void => undefined;
      unsubscribe();
    };
  }

  /**
   * Detach registrations before their providers are disconnected.
   *
   * @param discard - Drop registrations for a caller-initiated lifecycle change.
   */
  #detachProviderSubscriptions(discard: boolean): void {
    const subscriptions = [...this.#providerSubscriptions];
    this.#hasPendingSubscriptionRecovery = !discard;
    if (discard) {
      this.#providerSubscriptions.clear();
    }
    for (const subscription of subscriptions) {
      const { unsubscribe } = subscription;
      subscription.unsubscribe = (): void => undefined;
      try {
        unsubscribe();
      } catch (error) {
        this.#logProviderSubscriptionError(error);
      }
    }
    // Stream channels stop before their provider disconnects; readers stay
    // and the next successful initialization reopens them.
    this.#streams.rebind(
      (key) => key.providerId === PENDING_PROVIDER_CHANNEL_ID,
      (key) => ({ ...key, providerId: PENDING_PROVIDER_CHANNEL_ID }),
    );
  }

  /** Reattach surviving registrations after rollback or a later recovery. */
  #restoreProviderSubscriptions(): void {
    const provider = this.activeProviderInstance;
    if (!this.isInitialized || !provider) {
      return;
    }
    this.#hasPendingSubscriptionRecovery = false;
    for (const subscription of [...this.#providerSubscriptions]) {
      if (!this.#providerSubscriptions.has(subscription)) {
        continue;
      }
      try {
        const unsubscribe = subscription.open(provider);
        // A synchronous first update may cause the caller to unsubscribe.
        if (this.#providerSubscriptions.has(subscription)) {
          subscription.unsubscribe = unsubscribe;
        } else {
          unsubscribe();
        }
      } catch (error) {
        this.#logProviderSubscriptionError(error);
      }
    }
  }

  /**
   * Isolate subscription failures so other consumers can still recover.
   *
   * @param error - Subscription cleanup, invalidation or restoration failure.
   */
  #logProviderSubscriptionError(error: unknown): void {
    this.#logError(
      ensureError(error, 'PerpsController.providerSubscriptionRollback'),
      this.#getErrorContext('providerSubscriptionRollback'),
    );
  }

  /**
   * Join the shared channel for one `subscribeTo*` call, opening the venue
   * subscription when it is the first reader. The key comes from
   * `#getChannelKey`. A call made while no provider is active joins a pending
   * channel that opens on the next successful initialization.
   *
   * @param stream - Stream name.
   * @param params - The caller's parameters.
   * @param open - Opens the venue subscription for the channel.
   * @param source - Replay, delivery, recovery and REST seed behaviour of the
   * stream, as in `StreamChannelSource`.
   * @param source.read - REST read seeding the channel and run once per drop.
   * @param source.reportsOnly - The source recovers from its own failures.
   * @returns Cleanup that leaves the channel.
   */
  #subscribeToChannel<
    Params extends {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      callback: (...args: any[]) => void;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      onError?: (error: Error, ...detail: any[]) => void;
      throttleMs?: number;
      onReset?: () => void;
    },
  >(
    stream: PerpsStreamName,
    params: Params,
    open: (params: Params) => () => void,
    source: Omit<
      StreamChannelSource<Parameters<Params['callback']>>,
      'open' | 'read'
    > & {
      read?: () => Promise<Parameters<Params['callback']> | undefined>;
      reportsOnly?: boolean;
    } = {},
  ): () => void {
    const { callback, onError, throttleMs, onReset, ...options } = params;
    const { read, reportsOnly, ...channelSource } = source;
    return this.#streams.subscribe<Parameters<Params['callback']>>(
      this.#getChannelKey(stream, options),
      {
        ...channelSource,
        read: read
          ? async (key): Promise<Parameters<Params['callback']> | undefined> =>
              key.providerId === PENDING_PROVIDER_CHANNEL_ID
                ? undefined
                : await read()
          : undefined,
        open: (emit, fail, key, report) => {
          // A pending channel opens when `#rebindStreams` finds a provider.
          if (key.providerId === PENDING_PROVIDER_CHANNEL_ID) {
            return () => undefined;
          }
          this.#openingChannelSources += 1;
          try {
            return open({
              ...params,
              throttleMs: undefined,
              onReset: undefined,
              callback: emit,
              // Every reader of the channel hears its failures, not only the
              // reader that opened it. A list retries its own reads, and the
              // aggregated provider reopens one failed venue by itself.
              onError:
                reportsOnly ||
                (ALL_VENUE_STREAMS.has(stream) &&
                  this.getActiveProviderOrNull()?.protocolId === 'aggregated')
                  ? report
                  : fail,
            });
          } finally {
            this.#openingChannelSources -= 1;
          }
        },
      },
      { callback, onError, throttleMs, onReset },
    );
  }

  /**
   * The channel key of a stream: every parameter but the callbacks and
   * `throttleMs` (each reader throttles on its own), the active provider
   * instance, and for account streams the account, the selected one when none
   * is given. `prices` symbols are sorted so their order does not split
   * channels.
   *
   * In aggregated mode the key of a stream that follows the default provider
   * names that provider, so the channel moves when the default changes.
   *
   * @param stream - Stream name.
   * @param options - The stream's parameters without callbacks.
   * @param defaultProvider - Default provider about to apply, when it differs
   * from the aggregated provider's own.
   * @returns The channel key.
   */
  #getChannelKey(
    stream: string,
    options: Record<string, unknown>,
    defaultProvider?: PerpsProviderType,
  ): StreamChannelKey {
    const provider = this.getActiveProviderOrNull();
    const { symbols } = options;
    const defaultRoute =
      provider instanceof AggregatedPerpsProvider &&
      options.providerId === undefined &&
      !ALL_VENUE_STREAMS.has(stream)
        ? `:${defaultProvider ?? provider.getWriteProviderId()}`
        : '';
    return {
      stream,
      providerId: provider
        ? `${this.#getProviderChannelId(provider)}${defaultRoute}`
        : PENDING_PROVIDER_CHANNEL_ID,
      accountId: ACCOUNT_STREAMS.has(stream)
        ? this.#getChannelAccountId(options)
        : undefined,
      options:
        stream === 'prices' && Array.isArray(symbols)
          ? { ...options, symbols: symbols.map(String).sort() }
          : options,
    };
  }

  /**
   * Move channels whose provider or selected account changed to the current
   * one: readers keep their subscription, receive `onReset`, then the new
   * context's data. Pending channels open here. Moves nothing while no
   * provider is active.
   *
   * @param route - A default provider change being applied.
   * @param route.defaultProvider - The new default provider.
   * @param route.onStopped - Applies it, once the streams that move stopped.
   */
  #rebindStreams(
    route: { defaultProvider?: PerpsProviderType; onStopped?: () => void } = {},
  ): void {
    if (!this.getActiveProviderOrNull()) {
      route.onStopped?.();
      return;
    }
    const nextKey = (key: StreamChannelKey): StreamChannelKey =>
      this.#getChannelKey(key.stream, key.options ?? {}, route.defaultProvider);
    this.#streams.rebind(
      (key) => {
        const next = nextKey(key);
        return (
          next.providerId === key.providerId && next.accountId === key.accountId
        );
      },
      nextKey,
      {
        // A venue may bind one wallet for all its user streams: a stream for a
        // named account lets the selected account's streams bind first.
        restart: (key) =>
          ACCOUNT_STREAMS.has(key.stream) &&
          typeof key.options?.accountId === 'string',
        onStopped: route.onStopped,
      },
    );
  }

  /**
   * The last value a stream's channel delivered, for a synchronous first
   * render (such as React's `useSyncExternalStore`). Uses the same channel
   * as a `subscribeTo*` call with these parameters.
   *
   * @param stream - Stream name.
   * @param params - The `subscribeTo*` parameters; callbacks and throttle are
   * ignored.
   * @returns The callback arguments last delivered, or `undefined` when the
   * channel is not open or has no value yet.
   */
  getStreamSnapshot<Stream extends PerpsStreamName>(
    stream: Stream,
    params: PerpsStreamSnapshotParams<Stream>,
  ): PerpsStreamSnapshot<Stream> | undefined {
    const {
      callback: _callback,
      onError: _onError,
      onReset: _onReset,
      throttleMs: _throttleMs,
      ...options
    } = params as Record<string, unknown>;
    return this.#streams.getLast(this.#getChannelKey(stream, options)) as
      | PerpsStreamSnapshot<Stream>
      | undefined;
  }

  /**
   * Stop and restart every open stream's venue subscription, keeping readers
   * and last values. For a socket that reports open but no longer delivers,
   * such as after an app returns to the foreground.
   */
  resubscribeStreams(): void {
    this.#streams.reopenAll();
  }

  /**
   * Account part of an account stream's channel key: the explicit account,
   * else the selected one.
   *
   * @param options - The stream's parameters without callbacks.
   * @returns The account key.
   */
  #getChannelAccountId(options: object): string {
    if ('accountId' in options && typeof options.accountId === 'string') {
      return options.accountId;
    }
    const selected = getSelectedEvmAccountFromMessenger(this.messenger);
    return `selected:${selected?.address.toLowerCase() ?? 'none'}`;
  }

  /**
   * Stable id of a provider instance for channel keys.
   *
   * @param provider - Provider instance.
   * @returns Its id.
   */
  #getProviderChannelId(provider: PerpsProvider): number {
    let id = this.#providerChannelIds.get(provider);
    if (id === undefined) {
      this.#nextProviderChannelId += 1;
      id = this.#nextProviderChannelId;
      this.#providerChannelIds.set(provider, id);
    }
    return id;
  }

  // Live data delegation (NO Redux) - delegates to active provider

  /**
   * Subscribe to live price updates
   *
   * @param params - The operation parameters.
   * @returns A cleanup function to remove the subscription.
   */
  subscribeToPrices(params: SubscribePricesParams): () => void {
    return this.#subscribeToChannel(
      'prices',
      params,
      (channelParams) => this.#openPrices(channelParams),
      { reduce: reducePrices, delivery: 'merge' },
    );
  }

  /**
   * Open the venue subscription behind a `prices` channel.
   *
   * @param params - The channel's parameters.
   * @returns A cleanup function to remove the subscription.
   */
  #openPrices(params: SubscribePricesParams): () => void {
    const provider = this.getActiveProviderOrNull();
    if (!provider) {
      return () => {
        // No-op: Provider not initialized
      };
    }
    try {
      return this.#trackProviderSubscription(provider, (nextProvider) =>
        nextProvider.subscribeToPrices(params),
      );
    } catch (error) {
      const safeError = ensureError(error, 'PerpsController.subscribeToPrices');
      this.#logError(
        safeError,
        this.#getErrorContext(
          'subscribeToPrices',
          {
            symbols: params.symbols?.join(','),
          },
          CONNECTION_ERROR_TAGS,
        ),
      );
      params.onError?.(safeError);
      return () => {
        // No-op
      };
    }
  }

  /**
   * Subscribe to live position updates
   *
   * @param params - The operation parameters.
   * @returns A cleanup function to remove the subscription.
   */
  subscribeToPositions(params: SubscribePositionsParams): () => void {
    return this.#subscribeToChannel(
      'positions',
      params,
      (channelParams) => this.#openPositions(channelParams),
      {
        read: async (): Promise<[Position[], boolean?] | undefined> =>
          params.accountId === undefined
            ? [await this.getPositions(), params.includeSnapshotStatus]
            : undefined,
      },
    );
  }

  /**
   * Open the venue subscription behind a `positions` channel.
   *
   * @param params - The channel's parameters.
   * @returns A cleanup function to remove the subscription.
   */
  #openPositions(params: SubscribePositionsParams): () => void {
    const provider = this.getActiveProviderOrNull();
    if (!provider) {
      return () => {
        // No-op: Provider not initialized
      };
    }
    try {
      return this.#trackProviderSubscription(provider, (nextProvider) =>
        nextProvider.subscribeToPositions(params),
      );
    } catch (error) {
      const safeError = ensureError(
        error,
        'PerpsController.subscribeToPositions',
      );
      this.#logError(
        safeError,
        this.#getErrorContext(
          'subscribeToPositions',
          {
            accountId: params.accountId,
          },
          CONNECTION_ERROR_TAGS,
        ),
      );
      params.onError?.(safeError);
      return () => {
        // No-op
      };
    }
  }

  /**
   * Subscribe to live order fill updates
   *
   * @param params - The operation parameters.
   * @returns A cleanup function to remove the subscription.
   */
  subscribeToOrderFills(params: SubscribeOrderFillsParams): () => void {
    return this.#subscribeToChannel(
      'orderFills',
      params,
      (channelParams) => this.#openOrderFills(channelParams),
      { reduce: reduceFills, delivery: 'queue' },
    );
  }

  /**
   * Open the venue subscription behind a `orderFills` channel.
   *
   * @param params - The channel's parameters.
   * @returns A cleanup function to remove the subscription.
   */
  #openOrderFills(params: SubscribeOrderFillsParams): () => void {
    const provider = this.getActiveProviderOrNull();
    if (!provider) {
      return () => {
        // No-op: Provider not initialized
      };
    }
    try {
      return this.#trackProviderSubscription(provider, (nextProvider) =>
        nextProvider.subscribeToOrderFills(params),
      );
    } catch (error) {
      const safeError = ensureError(
        error,
        'PerpsController.subscribeToOrderFills',
      );
      this.#logError(
        safeError,
        this.#getErrorContext(
          'subscribeToOrderFills',
          {
            accountId: params.accountId,
          },
          CONNECTION_ERROR_TAGS,
        ),
      );
      params.onError?.(safeError);
      return () => {
        // No-op
      };
    }
  }

  /**
   * Stream TWAP lifecycle updates through the active provider.
   *
   * Providers without a native TWAP push channel do not implement this, and
   * the returned cleanup does nothing.
   *
   * @param params - Subscription parameters including callback and account ID.
   * @returns A cleanup function to remove the subscription.
   */
  subscribeToTwapOrders(params: SubscribeTwapOrdersParams): () => void {
    return this.#subscribeToChannel('twapOrders', params, (channelParams) =>
      this.#openTwapOrders(channelParams),
    );
  }

  /**
   * Open the venue subscription behind a `twapOrders` channel.
   *
   * @param params - The channel's parameters.
   * @returns A cleanup function to remove the subscription.
   */
  #openTwapOrders(params: SubscribeTwapOrdersParams): () => void {
    const provider = this.getActiveProviderOrNull();
    if (!provider?.subscribeToTwapOrders) {
      return () => {
        // No-op: provider missing or without a native TWAP push channel
      };
    }
    try {
      return this.#trackProviderSubscription(
        provider,
        (nextProvider) =>
          nextProvider.subscribeToTwapOrders?.(params) ?? (() => undefined),
      );
    } catch (error) {
      const safeError = ensureError(
        error,
        'PerpsController.subscribeToTwapOrders',
      );
      this.#logError(
        safeError,
        this.#getErrorContext(
          'subscribeToTwapOrders',
          {
            accountId: params.accountId,
          },
          CONNECTION_ERROR_TAGS,
        ),
      );
      params.onError?.(safeError);
      return () => {
        // No-op
      };
    }
  }

  /**
   * Keep one merged, live TWAP list for the active provider: one read and the
   * venue stream merged by schedule, execution totals raised from the slice
   * fills the stream carries. Split it with `partitionTwapOrders`. Follows the
   * selected account.
   *
   * @param params - Listener and optional error listener.
   * @returns A cleanup function that stops reads and the stream.
   */
  subscribeToLiveTwapOrders(params: SubscribeLiveTwapOrdersParams): () => void {
    return this.#subscribeToChannel(
      'liveTwapOrders',
      params,
      (channelParams) => this.#openLiveTwapOrders(channelParams),
      { reportsOnly: true },
    );
  }

  /**
   * Open the venue subscription behind a `liveTwapOrders` channel.
   *
   * @param params - The channel's parameters.
   * @returns A cleanup function to remove the subscription.
   */
  #openLiveTwapOrders(params: SubscribeLiveTwapOrdersParams): () => void {
    return createLiveTwapOrderList({
      source: {
        getTwapOrders: async () => await this.getTwapOrders(),
        subscribeToTwapOrders: (streamParams) =>
          this.#subscribeToTwapOrdersWhenReady(streamParams),
        getContextKey: () => this.#getOrderListContextKey(),
        subscribeToContextChanges: (listener) =>
          this.#subscribeToOrderListContextChanges(listener),
      },
      callback: params.callback,
      onError: params.onError,
    });
  }

  /**
   * Open the TWAP stream once the active provider is ready, and open it again
   * each time the controller finishes initializing. A switch, or a client
   * reconnect that keeps the same account, provider and network, tears the
   * provider stream down, and the new provider has no stream until it is
   * ready.
   *
   * @param params - Subscription parameters including callback.
   * @returns A cleanup function that closes the stream, or cancels opening it.
   */
  #subscribeToTwapOrdersWhenReady(
    params: SubscribeTwapOrdersParams,
  ): () => void {
    let closed = false;
    let attempt = 0;
    let unsubscribe: (() => void) | undefined;
    const open = (): void => {
      unsubscribe?.();
      unsubscribe = undefined;
      attempt += 1;
      const current = attempt;
      this.#getActiveProviderWhenReady()
        .then(() => {
          if (closed || current !== attempt) {
            return;
          }
          const opened = this.subscribeToTwapOrders(params);
          // A synchronous first push may already have closed this opener.
          if (closed || current !== attempt) {
            opened();
          } else {
            unsubscribe = opened;
          }
        })
        // A read reports the same failure through the list's onError.
        .catch(() => undefined);
    };
    let wasInitialized =
      this.state.initializationState === InitializationState.Initialized;
    const onStateChange = (): void => {
      const isInitialized =
        this.state.initializationState === InitializationState.Initialized;
      if (isInitialized && !wasInitialized && !closed) {
        open();
      }
      wasInitialized = isInitialized;
    };
    this.messenger.subscribe('PerpsController:stateChanged', onStateChange);
    open();
    return () => {
      closed = true;
      this.messenger.unsubscribe('PerpsController:stateChanged', onStateChange);
      unsubscribe?.();
    };
  }

  /**
   * Keep running and history chase lists for the active provider, read when
   * the provider reports a chase change and never on a timer. Ended
   * chases stay in history after the provider drops them, up to
   * `CHASE_ORDER_CONFIG.HistoryLimit`.
   *
   * @param params - Listener and optional error listener.
   * @returns A cleanup function that stops reads.
   */
  subscribeToChaseOrderLists(
    params: SubscribeChaseOrderListsParams,
  ): () => void {
    return this.#subscribeToChannel(
      'chaseOrderLists',
      params,
      (channelParams) => this.#openChaseOrderLists(channelParams),
      { reportsOnly: true },
    );
  }

  /**
   * Open the venue subscription behind a `chaseOrderLists` channel.
   *
   * @param params - The channel's parameters.
   * @returns A cleanup function to remove the subscription.
   */
  #openChaseOrderLists(params: SubscribeChaseOrderListsParams): () => void {
    return createLiveChaseOrderList({
      source: {
        getChaseOrders: async () => await this.getChaseOrders(),
        subscribeToChaseOrderChanges: (listener) =>
          this.getActiveProviderOrNull()?.subscribeToChaseOrderChanges?.({
            callback: listener,
          }) ?? ((): void => undefined),
        getContextKey: () => this.#getOrderListContextKey(),
        subscribeToContextChanges: (listener) =>
          this.#subscribeToOrderListContextChanges(listener),
        subscribeToChaseCancellations: (listener) => {
          this.#chaseCancellationListeners.add(listener);
          return () => {
            this.#chaseCancellationListeners.delete(listener);
          };
        },
      },
      callback: params.callback,
      onError: params.onError,
    });
  }

  /**
   * Name the account, provider and network that order reads answer for, so a
   * live list can drop rows when any of them changes.
   *
   * @returns Context key for live order lists.
   */
  #getOrderListContextKey(): string {
    const account = getSelectedEvmAccountFromMessenger(this.messenger);
    return [
      this.state.activeProvider,
      this.state.isTestnet ? 'testnet' : 'mainnet',
      account?.address.toLowerCase() ?? '',
    ].join(':');
  }

  /**
   * Call a listener whenever the provider, network or selected account may
   * have changed, so a live list can clear without waiting for its next read.
   *
   * @param listener - Called on each possible change.
   * @returns A function that stops the calls.
   */
  #subscribeToOrderListContextChanges(listener: () => void): () => void {
    const handler = (): void => listener();
    this.messenger.subscribe('PerpsController:stateChanged', handler);
    this.messenger.subscribe(
      'AccountsController:selectedAccountChange',
      handler,
    );
    this.messenger.subscribe(
      'AccountTreeController:selectedAccountGroupChange',
      handler,
    );
    return () => {
      this.messenger.unsubscribe('PerpsController:stateChanged', handler);
      this.messenger.unsubscribe(
        'AccountsController:selectedAccountChange',
        handler,
      );
      this.messenger.unsubscribe(
        'AccountTreeController:selectedAccountGroupChange',
        handler,
      );
    };
  }

  /**
   * Subscribe to live order updates
   *
   * @param params - The operation parameters.
   * @returns A cleanup function to remove the subscription.
   */
  subscribeToOrders(params: SubscribeOrdersParams): () => void {
    return this.#subscribeToChannel(
      'orders',
      params,
      (channelParams) => this.#openOrders(channelParams),
      {
        shouldRetry: (error) => !isOrdersStreamPaused(error),
        getSnapshotAfterError: (error, snapshot, providerId) => {
          if (!isOrdersStreamPaused(error)) {
            return;
          }
          const otherOrders =
            providerId === undefined
              ? undefined
              : snapshot?.[0].filter(
                  (order) => order.providerId !== providerId,
                );
          const retainedSnapshot: [Order[]] | undefined = otherOrders?.length
            ? [otherOrders]
            : undefined;
          return { snapshot: retainedSnapshot };
        },
        read: async (): Promise<
          [Order[], PerpsProviderType?, boolean?] | undefined
        > =>
          params.accountId === undefined
            ? [
                await this.getOpenOrders({ throwOnUnavailable: true }),
                undefined,
                params.includeSnapshotStatus,
              ]
            : undefined,
      },
    );
  }

  /**
   * Open the venue subscription behind a `orders` channel.
   *
   * @param params - The channel's parameters.
   * @returns A cleanup function to remove the subscription.
   */
  #openOrders(params: SubscribeOrdersParams): () => void {
    const provider = this.getActiveProviderOrNull();
    if (!provider) {
      return () => {
        // No-op: Provider not initialized
      };
    }
    try {
      return this.#trackProviderSubscription(provider, (nextProvider) =>
        nextProvider.subscribeToOrders(params),
      );
    } catch (error) {
      const safeError = ensureError(error, 'PerpsController.subscribeToOrders');
      this.#logError(
        safeError,
        this.#getErrorContext(
          'subscribeToOrders',
          {
            accountId: params.accountId,
          },
          CONNECTION_ERROR_TAGS,
        ),
      );
      params.onError?.(safeError);
      return () => {
        // No-op
      };
    }
  }

  /**
   * Refresh the live balance owner if the selected group's membership changed.
   * Alignment does not always emit a new selection event.
   *
   * @param accountId - Explicit scope, when supplied. Reads and streams for
   * another wallet do not reconcile the selected wallet's state.
   * @returns The current trading address, if selected.
   */
  #reconcileSelectedTradingAddress(
    accountId?: CaipAccountId,
  ): string | undefined {
    if (this.#selectedTradingAddress === null) {
      return undefined;
    }
    const address = getSelectedEvmAccountFromMessenger(
      this.messenger,
    )?.address.toLowerCase();
    if (
      accountId === undefined ||
      (address !== undefined && getCaipAccountAddress(accountId) === address)
    ) {
      this.#setSelectedTradingAddress(address);
    }
    return address;
  }

  /**
   * Clear balances when the wallet changes or restored ownership is unknown.
   * Account tree reinitialization may repeat a valid selection.
   *
   * @param address - Resolved wallet address, or null for explicit deselection.
   */
  #setSelectedTradingAddress(address: string | null | undefined): void {
    const walletChanged =
      (this.#selectedTradingAddress ?? undefined) !== (address ?? undefined);
    this.#selectedTradingAddress = address;
    if (walletChanged) {
      this.#selectedAccountGeneration += 1;
    }
    if (walletChanged || this.#hasUnverifiedAccountBalances) {
      this.#clearSelectedWalletSnapshot();
      this.#scheduleVenueSnapshotRefresh();
    }
  }

  #clearSelectedWalletSnapshot(): void {
    this.#hasUnverifiedAccountBalances = false;
    this.update((state) => {
      state.accountState = null;
      state.perpsBalances = {};
      state.exchangeAccountStatuses = {};
    });
  }

  #scheduleVenueSnapshotRefresh(): void {
    this.refreshRegisteredVenueBalances().catch((error: unknown) => {
      this.#debugLog('PerpsController: Venue snapshot refresh interrupted', {
        error,
      });
    });
  }

  #getVenueSnapshotGuard(
    providerId: PerpsProviderType,
    provider: PerpsProvider,
    address: string,
  ): () => boolean {
    const { isTestnet, activeProvider } = this.state;
    const lifecycle = this.#lifecycleGeneration;
    const accountGeneration = this.#selectedAccountGeneration;
    return () =>
      this.isInitialized &&
      lifecycle === this.#lifecycleGeneration &&
      accountGeneration === this.#selectedAccountGeneration &&
      this.#selectedTradingAddress === address &&
      isTestnet === this.state.isTestnet &&
      activeProvider === this.state.activeProvider &&
      this.providers.get(providerId) === provider &&
      getSelectedEvmAccountFromMessenger(
        this.messenger,
      )?.address.toLowerCase() === address;
  }

  /**
   * Seed confirmed balances and registration for the selected wallet at every
   * registered venue, including venues not covered by the active stream.
   */
  async refreshRegisteredVenueBalances(): Promise<void> {
    const address = this.#selectedTradingAddress;
    if (!address || !this.isInitialized || this.#disconnectOperationPromise) {
      return;
    }
    await Promise.all(
      Array.from(this.providers, ([providerId, provider]) =>
        this.#refreshVenueAccountSnapshot(providerId, provider, address),
      ),
    );
  }

  async #refreshVenueAccountSnapshot(
    providerId: PerpsProviderType,
    provider: PerpsProvider,
    accountAddress: string,
  ): Promise<RefreshVenueAccountResult> {
    const isCurrent = this.#getVenueSnapshotGuard(
      providerId,
      provider,
      accountAddress,
    );
    if (!isCurrent()) {
      return { status: 'skipped' };
    }
    const loading: ExchangeAccountStatusState = {
      status: 'loading',
      accountAddress,
    };
    const ownsRefresh = (): boolean =>
      this.state.exchangeAccountStatuses[providerId] === loading;
    this.update((state) => {
      delete state.perpsBalances[providerId];
      state.exchangeAccountStatuses[providerId] = loading;
    });
    let account: AccountState | undefined;
    let status:
      | Exclude<RefreshVenueAccountResult, { status: 'skipped' }>
      | undefined;
    try {
      account = await this.getAccountState({
        providerId,
        throwOnUnavailable: true,
      });
      if (isCurrent() && ownsRefresh()) {
        const registration =
          account.exchangeAccountStatus ??
          (await this.#readExchangeAccountStatus(provider, { providerId }));
        status = {
          ...registration,
          status: 'ready',
          accountAddress,
          updatedAt: Date.now(),
        };
      }
    } catch (error) {
      let code = error instanceof Error ? error.message : undefined;
      if (error instanceof PerpsControllerError) {
        code = error.errorCode;
      }
      status = {
        status: 'error',
        accountAddress,
        error: isPerpsErrorCode(code) ? code : PERPS_ERROR_CODES.UNKNOWN_ERROR,
      };
    }
    // The identity of the loading entry orders overlapping reads and stream
    // observations even when there has never been a balance for this venue.
    if (!ownsRefresh()) {
      return { status: 'skipped' };
    }
    const next = isCurrent() ? status : undefined;
    // The REST snapshot's balance is older than any stream observation that
    // landed during the read: the stream keeps balance ownership, and only
    // the registration result publishes.
    const balanceSuperseded = this.#supersededRefreshBalances.has(loading);
    const balance =
      next?.status === 'ready' && account && !balanceSuperseded
        ? {
            totalBalance: account.totalBalance,
            unrealizedPnl: account.unrealizedPnl,
            ...(account.withdrawableBalance === undefined
              ? {}
              : { withdrawableBalance: account.withdrawableBalance }),
            lastUpdated: Date.now(),
          }
        : undefined;
    this.update((state) => {
      if (balance) {
        state.perpsBalances[providerId] = balance;
      }
      if (next) {
        state.exchangeAccountStatuses[providerId] = next;
      } else {
        delete state.exchangeAccountStatuses[providerId];
      }
    });
    if (next?.status === 'ready' && !balance) {
      return { status: 'skipped' };
    }
    return next ?? { status: 'skipped' };
  }

  /**
   * Balance claims the stream superseded, keyed by the superseded read's
   * loading marker. Registration ownership is independent of this set.
   */
  readonly #supersededRefreshBalances =
    new WeakSet<ExchangeAccountStatusState>();

  /**
   * A stream observation supersedes the pending read's BALANCE claim even
   * when it carries no balance or registration: the streamed balance is
   * newer than the in-flight REST snapshot. Registration ownership is
   * separate — the marker stays, so the read's registration result still
   * publishes when the read completes.
   *
   * @param _state - Controller state draft (nested objects are cloned; the
   * live state entry is read instead).
   * @param providerId - Venue that emitted the observation.
   */
  #supersedeVenueRefresh(
    _state: PerpsControllerState,
    providerId: string,
  ): void {
    if (!isPerpsProviderType(providerId)) {
      return;
    }
    // The update draft clones nested objects: key the supersession on the
    // live state's marker, which is the identity `ownsRefresh()` checks.
    const pending = this.state.exchangeAccountStatuses[providerId];
    if (pending?.status === 'loading') {
      this.#supersededRefreshBalances.add(pending);
    }
  }

  /**
   * Subscribe to live account updates.
   * Updates controller state (Redux) when new account data arrives so consumers
   * like usePerpsBalanceTokenFilter (PayWithModal) see the latest balance.
   *
   * @param params - The operation parameters.
   * @returns A cleanup function to remove the subscription.
   */
  subscribeToAccount(params: SubscribeAccountParams): () => void {
    return this.#subscribeToChannel('account', params, (channelParams) =>
      this.#openAccount(channelParams),
    );
  }

  /**
   * Open the venue subscription behind a `account` channel.
   *
   * @param params - The channel's parameters.
   * @returns A cleanup function to remove the subscription.
   */
  #openAccount(params: SubscribeAccountParams): () => void {
    const provider = this.getActiveProviderOrNull();
    if (!provider) {
      return () => {
        // No-op: Provider not initialized
      };
    }
    try {
      const { accountId, callback: originalCallback } = params;
      return this.#trackProviderSubscription(provider, (nextProvider) => {
        // Capture each opening's account, including implicit selection, so
        // late emissions after an account switch cannot own selected state.
        // A malformed explicit id names no account and never owns state.
        if (accountId === undefined) {
          this.#reconcileSelectedTradingAddress();
        }
        const streamAddress =
          accountId === undefined
            ? getSelectedEvmAccountFromMessenger(
                this.messenger,
              )?.address.toLowerCase()
            : getCaipAccountAddress(accountId);
        const ownsSelection = (address: string): boolean =>
          this.activeProviderInstance === nextProvider &&
          this.#reconcileSelectedTradingAddress(accountId) === address &&
          this.isInitialized &&
          this.#selectedTradingAddress === address &&
          this.activeProviderInstance === nextProvider;
        // Multi-venue streams report unavailability in the aggregate callback.
        // A direct stream can fail before it emits even a null snapshot.
        const venues =
          nextProvider instanceof AggregatedPerpsProvider
            ? nextProvider.getProviderIds()
            : [nextProvider.protocolId];
        const supersedePendingRead = (): void => {
          if (
            venues.length === 1 &&
            streamAddress !== undefined &&
            ownsSelection(streamAddress)
          ) {
            this.update((state) =>
              this.#supersedeVenueRefresh(state, venues[0]),
            );
          }
        };
        const subscriptionParams: AggregatedAccountSubscriptionParams = {
          ...params,
          onError: (error) => {
            supersedePendingRead();
            params.onError?.(error);
          },
          callback: (account, aggregate, sourceProviderId) => {
            const ownsState =
              streamAddress !== undefined && ownsSelection(streamAddress);
            if (ownsState && account) {
              this.update((state) => {
                state.accountState = account;
                state.lastUpdateTimestamp = Date.now();
                state.lastError = null;

                // One balance entry per venue with data, keyed by the venue
                // that actually served it. Aggregated updates carry explicit
                // per-venue entries; direct-provider updates are attributed
                // to their own venue id, or the active direct provider when
                // the venue does not stamp one.
                const timestamp = Date.now();
                const writeBalance = (
                  venueId: string,
                  balance: Pick<
                    AccountState,
                    | 'totalBalance'
                    | 'unrealizedPnl'
                    | 'withdrawableBalance'
                    | 'exchangeAccountStatus'
                  >,
                ): void => {
                  state.perpsBalances[venueId] = {
                    totalBalance: balance.totalBalance,
                    unrealizedPnl: balance.unrealizedPnl,
                    // Confirmed only: an entry exists just when the venue's
                    // balance read confirmed it, so clients never see a
                    // fabricated '0' for loading or failed venues.
                    ...(balance.withdrawableBalance === undefined
                      ? {}
                      : { withdrawableBalance: balance.withdrawableBalance }),
                    lastUpdated: timestamp,
                  };
                  if (
                    balance.exchangeAccountStatus &&
                    isPerpsProviderType(venueId)
                  ) {
                    state.exchangeAccountStatuses[venueId] = {
                      ...balance.exchangeAccountStatus,
                      status: 'ready',
                      accountAddress: streamAddress,
                      updatedAt: timestamp,
                    };
                  } else {
                    this.#supersedeVenueRefresh(state, venueId);
                  }
                };
                if (account.providerStates) {
                  for (const [providerId, entry] of Object.entries(
                    account.providerStates,
                  )) {
                    // Other venues' entries are cached for the combined total;
                    // they are not new observations of balance or registration.
                    if (
                      !entry ||
                      (sourceProviderId !== undefined &&
                        providerId !== sourceProviderId)
                    ) {
                      continue;
                    }
                    if (entry.status === 'available') {
                      writeBalance(providerId, entry.state);
                    } else if (entry.status === 'unavailable') {
                      // The venue's data is unavailable: drop its entry
                      // rather than keep exposing a stale value as live.
                      delete state.perpsBalances[providerId];
                      this.#supersedeVenueRefresh(state, providerId);
                    }
                    // Keep pending venues' balances only for the same wallet.
                  }
                } else {
                  const directVenueId =
                    state.activeProvider === 'aggregated'
                      ? undefined
                      : state.activeProvider;
                  const venueId = account.providerId ?? directVenueId;
                  if (venueId) {
                    // Other registered venues may have been confirmed by REST.
                    for (const staleVenue of Object.keys(state.perpsBalances)) {
                      if (
                        staleVenue !== venueId &&
                        (!isPerpsProviderType(staleVenue) ||
                          !this.providers.has(staleVenue))
                      ) {
                        delete state.perpsBalances[staleVenue];
                      }
                    }
                    writeBalance(venueId, account);
                  }
                }
              });
            } else if (ownsState) {
              this.update((state) => {
                state.accountState = null;
                state.lastUpdateTimestamp = Date.now();
                if (aggregate) {
                  // A null total may still contain pending venues. For the
                  // same wallet, only explicit unavailability clears them.
                  for (const providerId of aggregate.unavailableProviders) {
                    if (
                      sourceProviderId === undefined ||
                      providerId === sourceProviderId
                    ) {
                      delete state.perpsBalances[providerId];
                      this.#supersedeVenueRefresh(state, providerId);
                    }
                  }
                } else {
                  const directVenue =
                    sourceProviderId ?? nextProvider.protocolId;
                  if (isPerpsProviderType(directVenue)) {
                    delete state.perpsBalances[directVenue];
                    this.#supersedeVenueRefresh(state, directVenue);
                  }
                }
              });
            }
            if (aggregate) {
              originalCallback(account, aggregate);
            } else {
              originalCallback(account);
            }
          },
        };
        try {
          return nextProvider.subscribeToAccount(subscriptionParams);
        } catch (error) {
          if (
            error instanceof Error &&
            error.message === PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE
          ) {
            subscriptionParams.callback(null);
          } else {
            supersedePendingRead();
          }
          throw error;
        }
      });
    } catch (error) {
      const safeError = ensureError(
        error,
        'PerpsController.subscribeToAccount',
      );
      this.#logError(
        safeError,
        this.#getErrorContext(
          'subscribeToAccount',
          {
            accountId: params.accountId,
          },
          CONNECTION_ERROR_TAGS,
        ),
      );
      params.onError?.(safeError);
      return () => {
        // No-op
      };
    }
  }

  /**
   * Subscribe to full order book updates with multiple depth levels
   * Creates a dedicated L2Book subscription for real-time order book data
   *
   * @param params - The operation parameters.
   * @returns A cleanup function to remove the subscription.
   */
  subscribeToOrderBook(params: SubscribeOrderBookParams): () => void {
    // A replaced transport does not restore the book; the channel reopens it.
    return this.#subscribeToChannel(
      'orderBook',
      params,
      (channelParams) => this.#openOrderBook(channelParams),
      { reopenOnReconnect: true },
    );
  }

  /**
   * Open the venue subscription behind a `orderBook` channel.
   *
   * @param params - The channel's parameters.
   * @returns A cleanup function to remove the subscription.
   */
  #openOrderBook(params: SubscribeOrderBookParams): () => void {
    const provider = this.getActiveProviderOrNull();
    if (!provider) {
      return () => {
        // No-op: Provider not initialized
      };
    }
    try {
      return this.#trackProviderSubscription(provider, (nextProvider) =>
        nextProvider.subscribeToOrderBook(params),
      );
    } catch (error) {
      const safeError = ensureError(
        error,
        'PerpsController.subscribeToOrderBook',
      );
      this.#logError(
        safeError,
        this.#getErrorContext(
          'subscribeToOrderBook',
          {
            symbol: params.symbol,
            levels: params.levels,
          },
          CONNECTION_ERROR_TAGS,
        ),
      );
      params.onError?.(safeError);
      return () => {
        // No-op
      };
    }
  }

  /**
   * Stream one market's per-side available to trade, as the venue reports it,
   * through the provider route used by order placement. The venue pushes a
   * new value when the market's position, leverage or mark price changes.
   *
   * The callback only ever receives venue values. Until the first arrives the
   * value is unknown (`undefined` in clients). A call made while no provider
   * is active (before init or while reinitializing) opens once one is. When
   * the route conflicts with the active provider, or the provider cannot read
   * the value from its venue, `onError` is called so clients can fall back to
   * the order venue's own spendable balance.
   *
   * @param params - Market, optional route/account, callback and error handler.
   * @returns A cleanup function to remove the subscription.
   */
  subscribeToAvailableToTrade(
    params: SubscribeAvailableToTradeParams,
  ): () => void {
    return this.#subscribeToChannel(
      'availableToTrade',
      params,
      (channelParams) => this.#openAvailableToTrade(channelParams),
      {
        // An unsupported provider or route is permanent until context changes.
        shouldRetry: (error) => !isAvailableToTradeUnavailableError(error),
        // Every error makes the value unknown: replay and snapshots drop it.
        getSnapshotAfterError: () => ({}),
      },
    );
  }

  /**
   * Open the venue subscription behind a `availableToTrade` channel.
   *
   * @param params - The channel's parameters.
   * @returns A cleanup function to remove the subscription.
   */
  #openAvailableToTrade(params: SubscribeAvailableToTradeParams): () => void {
    const noop = (): void => {
      // No-op: value unavailable for this route
    };
    const open = (provider: PerpsProvider | null): (() => void) => {
      if (
        !provider?.subscribeToAvailableToTrade ||
        this.#hasConflictingProviderRoute(params.providerId, provider)
      ) {
        // Clients fall back to the order venue's spendable balance.
        params.onError?.(createAvailableToTradeUnavailableError());
        return noop;
      }
      return provider.subscribeToAvailableToTrade(params);
    };
    const provider = this.getActiveProviderOrNull();
    if (!provider) {
      return open(provider);
    }
    try {
      return this.#trackProviderSubscription(provider, open);
    } catch (error) {
      const safeError = ensureError(
        error,
        'PerpsController.subscribeToAvailableToTrade',
      );
      this.#logError(
        safeError,
        this.#getErrorContext(
          'subscribeToAvailableToTrade',
          { symbol: params.symbol, providerId: params.providerId },
          CONNECTION_ERROR_TAGS,
        ),
      );
      params.onError?.(safeError);
      return noop;
    }
  }

  /**
   * Read a market's most recent public trades (every user's trades, not only
   * the account's fills), newest first, from the active provider.
   *
   * Every trade has the same shape on every provider and carries its
   * `providerId`. If the active provider changes before the venue answers,
   * or in aggregated mode the default provider changes before an unrouted
   * read answers, this resolves to an empty list, so a previous provider's
   * trades never reach a client that already moved on.
   *
   * @param params - Market, optional limit (default 50) and provider route.
   * @returns The trades, newest first.
   * @throws When no provider is initialized, the route conflicts with the
   * active provider (`PROVIDER_NOT_FOUND`), the provider has no public trade
   * feed, `limit` is not a positive integer, or the venue request fails.
   */
  async getPublicTrades(params: GetPublicTradesParams): Promise<PublicTrade[]> {
    const provider = this.getActiveProvider();
    if (this.#hasConflictingProviderRoute(params.providerId, provider)) {
      throw new Error(PERPS_ERROR_CODES.PROVIDER_NOT_FOUND);
    }
    if (!provider.getPublicTrades) {
      throw new Error('Public trades not supported by provider');
    }
    const limit = params.limit ?? PUBLIC_TRADES_DEFAULT_LIMIT;
    if (!Number.isInteger(limit) || limit < 1) {
      throw new Error(`Invalid public trades limit: ${String(params.limit)}`);
    }
    try {
      const trades = await provider.getPublicTrades({ ...params, limit });
      if (this.getActiveProviderOrNull() !== provider) {
        return [];
      }
      return trades.filter((trade) => trade.symbol === params.symbol);
    } catch (error) {
      this.#logError(
        ensureError(error, 'PerpsController.getPublicTrades'),
        this.#getErrorContext(
          'getPublicTrades',
          { symbol: params.symbol, providerId: params.providerId },
          CONNECTION_ERROR_TAGS,
        ),
      );
      throw error;
    }
  }

  /**
   * Stream a market's public trades (every user's trades) from the active
   * provider, like the other market-data subscriptions.
   *
   * The callback receives each batch of new trades the venue pushes, newest
   * first. Only a subscription that opens the venue channel may first
   * receive the venue's recent trades; one that joins a market another
   * subscription already streams receives only new trades. Seed the list with
   * `getPublicTrades` and dedupe batches on `id`. Nothing is delivered
   * after the returned cleanup runs, after the provider that opened the
   * stream stops being the active one (provider
   * switch, testnet toggle, reinitialization), or for any other symbol.
   * Subscribe again once the new provider is active. In aggregated mode an
   * unrouted stream follows the default provider: `setDefaultProvider` moves
   * it to the new venue, like `subscribeToCandles`. After a reconnect, and
   * after a failure, the channel reopens the venue stream itself.
   *
   * When no provider is active, the route conflicts with the active
   * provider, or the provider has no public trade feed, this returns a no-op
   * cleanup and never calls back.
   *
   * @param params - Market, optional route, callback and error handler.
   * @returns A cleanup function to remove the subscription.
   */
  subscribeToPublicTrades(params: SubscribePublicTradesParams): () => void {
    return this.#subscribeToChannel(
      'publicTrades',
      params,
      (channelParams) => this.#openPublicTrades(channelParams),
      // A replaced transport does not restore trades; the channel reopens it.
      { replay: false, delivery: 'queue', reopenOnReconnect: true },
    );
  }

  /**
   * Open the venue subscription behind a `publicTrades` channel.
   *
   * @param params - The channel's parameters.
   * @returns A cleanup function to remove the subscription.
   */
  #openPublicTrades(params: SubscribePublicTradesParams): () => void {
    const noop = (): void => {
      // No-op: no public trade feed for this route
    };
    const provider = this.getActiveProviderOrNull();
    if (
      !provider?.subscribeToPublicTrades ||
      this.#hasConflictingProviderRoute(params.providerId, provider)
    ) {
      return noop;
    }
    let isActive = true;
    const isCurrent = (): boolean =>
      isActive && this.getActiveProviderOrNull() === provider;
    const { onError } = params;
    try {
      const unsubscribe = provider.subscribeToPublicTrades({
        ...params,
        callback: (trades) => {
          if (!isCurrent()) {
            return;
          }
          const matching = trades.filter(
            (trade) => trade.symbol === params.symbol,
          );
          if (matching.length > 0) {
            params.callback(matching);
          }
        },
        ...(onError
          ? {
              onError: (error: Error): void => {
                if (isCurrent()) {
                  onError(error);
                }
              },
            }
          : {}),
      });
      return () => {
        isActive = false;
        unsubscribe();
      };
    } catch (error) {
      const safeError = ensureError(
        error,
        'PerpsController.subscribeToPublicTrades',
      );
      this.#logError(
        safeError,
        this.#getErrorContext(
          'subscribeToPublicTrades',
          { symbol: params.symbol, providerId: params.providerId },
          CONNECTION_ERROR_TAGS,
        ),
      );
      params.onError?.(safeError);
      return noop;
    }
  }

  /**
   * Subscribe to live candle updates
   *
   * @param params - The operation parameters.
   * @returns A cleanup function to remove the subscription.
   */
  subscribeToCandles(params: SubscribeCandlesParams): () => void {
    // A replaced transport does not restore candles; the channel reopens them.
    return this.#subscribeToChannel(
      'candles',
      params,
      (channelParams) => this.#openCandles(channelParams),
      { reopenOnReconnect: true },
    );
  }

  /**
   * Open the venue subscription behind a `candles` channel.
   *
   * @param params - The channel's parameters.
   * @returns A cleanup function to remove the subscription.
   */
  #openCandles(params: SubscribeCandlesParams): () => void {
    const provider = this.getActiveProviderOrNull();
    if (!provider) {
      return () => {
        // No-op: Provider not initialized
      };
    }
    try {
      return this.#trackProviderSubscription(provider, (nextProvider) =>
        nextProvider.subscribeToCandles(params),
      );
    } catch (error) {
      const safeError = ensureError(
        error,
        'PerpsController.subscribeToCandles',
      );
      this.#logError(
        safeError,
        this.#getErrorContext(
          'subscribeToCandles',
          {
            symbol: params.symbol,
            interval: params.interval,
            duration: params.duration,
          },
          CONNECTION_ERROR_TAGS,
        ),
      );
      params.onError?.(safeError);
      return () => {
        // No-op
      };
    }
  }

  /**
   * Subscribe to open interest cap updates
   * Zero additional network overhead - data comes from existing webData3 subscription
   *
   * @param params - The operation parameters.
   * @returns A cleanup function to remove the subscription.
   */
  subscribeToOICaps(params: SubscribeOICapsParams): () => void {
    return this.#subscribeToChannel('oiCaps', params, (channelParams) =>
      this.#openOICaps(channelParams),
    );
  }

  /**
   * Open the venue subscription behind a `oiCaps` channel.
   *
   * @param params - The channel's parameters.
   * @returns A cleanup function to remove the subscription.
   */
  #openOICaps(params: SubscribeOICapsParams): () => void {
    const provider = this.getActiveProviderOrNull();
    if (!provider) {
      return () => {
        // No-op: Provider not initialized
      };
    }
    try {
      return this.#trackProviderSubscription(provider, (nextProvider) =>
        nextProvider.subscribeToOICaps(params),
      );
    } catch (error) {
      const safeError = ensureError(error, 'PerpsController.subscribeToOICaps');
      this.#logError(
        safeError,
        this.#getErrorContext(
          'subscribeToOICaps',
          {
            accountId: params.accountId,
          },
          CONNECTION_ERROR_TAGS,
        ),
      );
      params.onError?.(safeError);
      return () => {
        // No-op
      };
    }
  }

  /**
   * Configure live data throttling
   *
   * @param config - The configuration object.
   */
  setLiveDataConfig(config: Partial<LiveDataConfig>): void {
    try {
      const provider = this.getActiveProvider();
      provider.setLiveDataConfig(config);
    } catch (error) {
      this.#logError(
        ensureError(error, 'PerpsController.setLiveDataConfig'),
        this.#getErrorContext(
          'setLiveDataConfig',
          undefined,
          CONNECTION_ERROR_TAGS,
        ),
      );
    }
  }

  /**
   * Calculate trading fees through the active provider route.
   * Each provider owns its fee policy. An explicit provider route overrides
   * the active/default provider used by placement.
   *
   * @param params - The operation parameters.
   * @returns The fee calculation result for the trade.
   */
  async calculateFees(
    params: FeeCalculationParams,
  ): Promise<FeeCalculationResult> {
    const provider = await this.#resolveRoutedOrderProvider({
      orderType: params.orderType,
      providerId: params.providerId,
    });
    // Preview owns subscription hydration. The submit resolver remains a pure
    // cache read and can therefore never start a benefits request while an
    // order is being signed.
    await this.#rewardsIntegrationService.refreshSubscriptionBenefits();

    // ADR 0064: preview is also where the trading address is announced, so a
    // fill decoded off the HL fan-out can be attributed back to a profile.
    // Fire-and-forget — attribution plumbing must not delay or fail a quote.
    const selectedAccount = getSelectedEvmAccountFromMessenger(this.messenger);
    if (selectedAccount) {
      this.#rewardsIntegrationService
        .registerTradingAddress(selectedAccount.address, {
          isTestnet: this.state.isTestnet,
        })
        .catch(() => {
          /* never blocks a fee preview */
        });
    }

    // The preview quotes the same blended rate the submit path charges, which
    // is only possible once the order notional reaches the resolver. `amount`
    // is the order notional in USD for the quote being previewed.
    const orderNotionalUsd = params.amount
      ? Number.parseFloat(params.amount)
      : undefined;
    const feeResolution = await this.#rewardsIntegrationService.resolveFee(
      orderNotionalUsd,
      {
        providerId:
          provider.getWriteProviderId?.(params.providerId) ??
          provider.protocolId,
        isTestnet: this.state.isTestnet,
      },
    );
    // Taken from the resolution rather than read separately: a second read can
    // observe a different snapshot if the cache is invalidated or the feature
    // flag flips between the two, which would surface metadata describing a
    // waiver the quoted rates do not reflect.
    const waiverStatus = feeResolution.subscription;
    const context = this.#createServiceContext('calculateFees', {
      subscriptionFeeWaiver:
        waiverStatus.reason === 'no-source' ? undefined : waiverStatus,
      feeResolution,
    });
    return this.#marketDataService.calculateFees({ provider, params, context });
  }

  /**
   * Sign HyperLiquid L1 actions (orders, cancels, leverage, ...) for a main
   * account on a network with an approved agent, or pin them to the main
   * account with null (`getAgentSigner` is then not asked for that account and
   * network until `clearAgentSigners`). User-signed actions stay on the main
   * account, and the agent is never used for another account or network. The
   * controller keeps the binding across provider re-creation (a provider or
   * network switch, or re-initialization), so it can also be set before
   * `init`. Like every controller action, it is available through the
   * messenger once `init` has run.
   *
   * @param account - The main account and network the agent is approved for.
   * @param agentSigner - The host-owned agent signer, or null to pin the main
   * account.
   */
  setAgentSigner(
    account: PerpsAgentAccount,
    agentSigner: PerpsAgentSigner | null,
  ): void {
    this.#agentBindings.set(account, agentSigner);
    // Drop agents the providers already resolved so the binding applies to
    // the next L1 action.
    this.#clearProviderAgentSigners();
  }

  /**
   * Forget every HyperLiquid agent, set or resolved, so the next L1 action
   * asks `providerCredentials.hyperliquid.getAgentSigner` again; an answer
   * still pending is discarded too. Call it when the wallet locks (with
   * `getAgentSigner` returning null while locked) and nothing signs with an
   * agent until it returns one again. Like every controller action, it is
   * available through the messenger once `init` has run.
   */
  clearAgentSigners(): void {
    this.#agentBindings.clear();
    this.#clearProviderAgentSigners();
  }

  /**
   * Drop the agents every provider resolved.
   */
  #clearProviderAgentSigners(): void {
    for (const provider of this.providers.values()) {
      provider.clearAgentSigners?.();
    }
  }

  /**
   * Run the active provider's deferred trading setup ahead of the first order
   * (HyperLiquid account migration, builder fee and referral; Lighter
   * venue-key registration), so its signatures happen in one guided session,
   * such as agent setup, instead of at order time. The builder fee and
   * Lighter's registration are signed by the main account; with an agent,
   * the referral and the account migration are L1 actions the agent signs.
   *
   * @returns `ready: true` when none of these steps will need a signature
   * again before the first order, and only while an account is selected and
   * the main account can sign, whichever provider answered (including
   * providers without deferred setup, for example in aggregated mode). A
   * HyperLiquid referral whose MetaMask referral code is not ready yet is
   * checked again at the next call, not before orders, so it does not hold
   * it back. Otherwise `ready: false`, without an error while a step will
   * be asked again (a declined HyperLiquid migration, builder fee or Lighter
   * registration, or a step the agent could not sign), or with:
   * - `KEYRING_LOCKED` when the main account cannot sign, before or during
   * setup;
   * - `EXCHANGE_ACCOUNT_NOT_FOUND` for a wallet with no account on the venue
   * yet;
   * - `NO_ACCOUNT_SELECTED` when no account is selected;
   * - `PROVIDER_LIFECYCLE_STALE` when the provider disconnected or the account
   * changed during setup;
   * - provider-tagged `UNKNOWN_ERROR` when HyperLiquid refused the builder fee
   * approval for a reason signing again cannot fix (for example the builder
   * wallet cannot be approved). The venue sentence stays on the error cause
   * and in the debug log; it is not logged to Sentry, and the approval is not
   * asked for again until the provider disconnects;
   * - otherwise a provider-tagged code for the error that stopped setup,
   * which is logged. Text that is not a known code becomes `UNKNOWN_ERROR`.
   * @throws Like the other provider-backed actions, `CLIENT_NOT_INITIALIZED`
   * before `init`, and `CLIENT_REINITIALIZING` or `PROVIDER_NOT_AVAILABLE`
   * when no active provider is available.
   */
  async prepareTradingWallet(): Promise<ReadyToTradeResult> {
    const provider = await this.#getActiveProviderWhenReady();
    // With nothing selected, the AccountsController answers an empty account.
    const readSelectedAddress = (): string | undefined => {
      const address = getSelectedEvmAccountFromMessenger(
        this.messenger,
      )?.address;
      return address ? address.toLowerCase() : undefined;
    };
    const addressAtStart = readSelectedAddress();
    const result = (await provider.prepareTradingWallet?.()) ?? {
      ready: true,
    };
    const address = readSelectedAddress();
    // The steps ran for the account selected when they started (in aggregated
    // mode, one provider after another), so their result is not the current
    // account's.
    if (address !== addressAtStart) {
      return {
        ready: false,
        error: PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE,
      };
    }
    if (!result.ready) {
      return result;
    }
    // A provider with nothing to prepare, alone or aggregated, checks neither
    // the signer nor the selected account.
    if (
      !isMainAccountSignerReady(
        this.#options.infrastructure.accountSigner,
        () => this.messenger.call('KeyringController:getState').isUnlocked,
      )
    ) {
      return { ready: false, error: PERPS_ERROR_CODES.KEYRING_LOCKED };
    }
    if (!address) {
      return { ready: false, error: PERPS_ERROR_CODES.NO_ACCOUNT_SELECTED };
    }
    return result;
  }

  /**
   * Approve the dedicated subscription builder outside order submission.
   *
   * @deprecated ADR 0064 replaced the dedicated subscription builder with cloid
   * marking on the standard builder, so there is nothing left to approve. Kept
   * as a no-op so clients still calling it keep building while they migrate;
   * remove it once cloid marking is verified in shadow mode.
   *
   * Resolves `true`, not `false`. The method answers "is the subscription
   * builder ready?", and the honest answer is now "nothing needs approving" —
   * a `false` would read as a setup failure to a caller that branches on it and
   * could block a waiver that is already fully in effect.
   * @returns Always `true`; no approval is required.
   */
  async approveSubscriptionBuilderFee(): Promise<boolean> {
    this.#debugLog(
      'PerpsController: approveSubscriptionBuilderFee is a no-op; subscription attribution now rides on the order cloid',
    );
    return true;
  }

  /**
   * Drop the cached subscription benefits snapshot.
   *
   * Call this when the identity behind the benefits changes — sign-out, or a
   * profile switch. The snapshot carries no profile identity of its own, so
   * without this it keeps answering for the previous profile until the next
   * successful refresh. The next fee resolution reports the waiver as
   * unavailable, so it is withheld until preview or lifecycle hydration.
   */
  invalidateSubscriptionBenefits(): void {
    this.#rewardsIntegrationService.invalidateSubscriptionBenefits();
    // The discount the fee rates were priced with may have changed.
    for (const refresh of this.#feeRateRefreshers) {
      refresh();
    }
  }

  /**
   * Disconnect provider and cleanup subscriptions
   * Call this when navigating away from Perps screens to prevent battery drain
   */
  async disconnect(): Promise<void> {
    while (this.#disconnectOperationPromise) {
      // Each explicit disconnect claims a teardown after the operation already
      // in flight. This lets a later disconnect close providers created by an
      // init call that was queued behind the same earlier teardown.
      this.#preloadStartRequested = false;
      await this.#disconnectOperationPromise;
    }

    // A disconnect stops the current preload session. A later start call made
    // while teardown is in flight sets this back to true and is resumed below.
    this.#preloadStartRequested = false;

    let resolveOperation = (): void => undefined;
    const operation = new Promise<void>((resolve) => {
      resolveOperation = resolve;
    });
    this.#disconnectOperationPromise = operation;

    try {
      await this.#performDisconnect();
    } finally {
      resolveOperation();
      if (this.#disconnectOperationPromise === operation) {
        this.#disconnectOperationPromise = null;
      }
      if (this.#preloadStartRequested) {
        this.startMarketDataPreload();
      }
    }
  }

  /**
   * Disconnect after this call has claimed the controller lifecycle.
   *
   * @returns A promise that resolves when teardown finishes.
   */
  async #performDisconnect(): Promise<void> {
    this.#detachProviderSubscriptions(true);
    this.#lifecycleGeneration += 1;
    this.#debugLog(
      'PerpsController: Disconnecting provider to cleanup subscriptions',
      {
        timestamp: new Date().toISOString(),
      },
    );

    // Stop preload interval and messenger subscriptions first,
    // so no background work fires while we tear down providers.
    if (this.#preloadTimer) {
      clearInterval(this.#preloadTimer);
      this.#preloadTimer = null;
    }
    if (this.#preloadStateUnsubscribe) {
      this.#preloadStateUnsubscribe();
      this.#preloadStateUnsubscribe = null;
    }
    if (this.#accountChangeUnsubscribe) {
      this.#accountChangeUnsubscribe();
      this.#accountChangeUnsubscribe = null;
    }
    this.#previousIsTestnet = null;
    this.#previousHip3ConfigVersion = null;

    const pendingReinitialization = this.#reinitializationOperationPromise;
    if (pendingReinitialization) {
      await pendingReinitialization;
    }

    // Initialization owns provider creation. Let it finish before teardown so
    // it cannot repopulate providers after this method clears the references.
    const pendingInitialization = this.#initializationPromise;
    if (pendingInitialization) {
      try {
        await pendingInitialization;
      } catch (error) {
        this.#logError(
          ensureError(error, 'PerpsController.disconnect.initialization'),
          this.#getErrorContext(
            'disconnect',
            {
              operation: 'awaitInitialization',
            },
            CONNECTION_ERROR_TAGS,
          ),
        );
      }
    }

    const provider = this.activeProviderInstance;
    if (provider) {
      try {
        await provider.disconnect();
      } catch (error) {
        this.#logError(
          ensureError(error, 'PerpsController.disconnect'),
          this.#getErrorContext('disconnect', undefined, CONNECTION_ERROR_TAGS),
        );
      }
    }

    // Clear stale reference so standalone reads don't route through old provider
    this.activeProviderInstance = null;
    this.update((state) => {
      state.effectiveProvider = null;
      state.exchangeAccountStatuses = {};
    });

    // Cleanup cached standalone provider (if any) — awaited to prevent races
    await this.#cleanupStandaloneProvider();

    // Note: Feature-flag subscription is NOT cleaned up here.
    // It is a controller-lifetime concern (set once in the constructor),
    // not a session-lifetime concern. Unsubscribing here would break
    // geo-blocking / HIP-3 flag propagation after disconnect → reconnect.

    // Reset initialization state to ensure proper reconnection
    this.isInitialized = false;
    this.#initializationPromise = null;
  }

  /**
   * Eligibility (Geo-Blocking)
   */

  /**
   * Fetch geo location
   *
   * Returned in Country or Country-Region format
   * Example: FR, DE, US-MI, CA-ON
   */
  /**
   * Refresh eligibility status
   */
  /**
   * Resume eligibility monitoring after onboarding completes.
   * Clears the deferred flag and triggers an immediate eligibility check
   * using the current remote feature flag state.
   */
  startEligibilityMonitoring(): void {
    this.#eligibilityCheckDeferred = false;
    try {
      const currentState = this.messenger.call(
        'RemoteFeatureFlagController:getState',
      );
      this.refreshEligibilityOnFeatureFlagChange(currentState);
    } catch (error) {
      this.#logError(
        ensureError(error, 'PerpsController.startEligibilityMonitoring'),
        this.#getErrorContext('startEligibilityMonitoring', {
          operation: 'readRemoteFeatureFlags',
        }),
      );
    }
  }

  /**
   * Stops geo-blocking eligibility monitoring.
   * Call this when the user disables basic functionality (e.g. useExternalServices becomes false).
   * Prevents geolocation calls until startEligibilityMonitoring() is called again.
   * Safe to call multiple times.
   */
  stopEligibilityMonitoring(): void {
    this.#eligibilityCheckDeferred = true;
  }

  async refreshEligibility(): Promise<void> {
    if (this.#eligibilityCheckDeferred) {
      return;
    }
    // The blocked-region list feeds the access fallback.
    this.#refreshPerpsAccessInBackground();

    // Capture the current version before starting the async operation.
    // This prevents race conditions where stale eligibility checks
    // (started with fallback config) overwrite results from newer checks
    // (started with remote config after it was fetched).
    const versionAtStart = this.#blockedRegionListVersion;

    try {
      const geoLocation = await this.messenger.call(
        'GeolocationController:getGeolocation',
      );

      const isEligible = await this.#eligibilityService.checkEligibility({
        blockedRegions: this.blockedRegionList.list,
        geoLocation,
      });

      // Only update state if the blocked region list hasn't changed while we were awaiting.
      // This prevents stale fallback-based eligibility checks from overwriting
      // results from remote-based checks.
      if (
        this.#blockedRegionListVersion !== versionAtStart ||
        this.#perpsAccessFlagEnabled
      ) {
        return;
      }

      this.update((state) => {
        state.isEligible = isEligible;
      });
    } catch (error) {
      this.#logError(
        ensureError(error, 'PerpsController.refreshEligibility'),
        this.#getErrorContext('refreshEligibility'),
      );

      // Only update on error if version is still current
      if (
        this.#blockedRegionListVersion === versionAtStart &&
        !this.#perpsAccessFlagEnabled
      ) {
        // Default to eligible on error
        this.update((state) => {
          state.isEligible = true;
        });
      }
    }
  }

  /**
   * Get block explorer URL for an address or just the base URL.
   *
   * @param params - Account address or a venue-qualified explorer request.
   * @returns Block explorer URL.
   * @throws If an explicitly requested venue is not registered (`PROVIDER_NOT_FOUND`).
   */
  getBlockExplorerUrl(
    params?: string | { address?: string; providerId?: PerpsProviderType },
  ): string {
    const { address, providerId } =
      typeof params === 'string' ? { address: params } : (params ?? {});
    const provider =
      providerId === undefined
        ? this.getActiveProvider()
        : this.#selectRegisteredProvider(providerId);
    return this.#marketDataService.getBlockExplorerUrl({ provider, address });
  }

  /**
   * Check if user is first-time for the current network
   *
   * @returns True if the condition is met.
   */
  isFirstTimeUserOnCurrentNetwork(): boolean {
    const currentNetwork = this.state.isTestnet ? 'testnet' : 'mainnet';
    return this.state.isFirstTimeUser[currentNetwork];
  }

  /**
   * Mark that the user has completed the tutorial/onboarding
   * This prevents the tutorial from showing again
   */
  markTutorialCompleted(): void {
    const currentNetwork = this.state.isTestnet ? 'testnet' : 'mainnet';

    this.#debugLog('PerpsController: Marking tutorial as completed', {
      timestamp: new Date().toISOString(),
      network: currentNetwork,
    });

    this.update((state) => {
      state.isFirstTimeUser[currentNetwork] = false;
    });
  }

  /*
   * Mark that user has placed their first successful order
   * This prevents the notification tooltip from showing again
   */
  markFirstOrderCompleted(): void {
    const currentNetwork = this.state.isTestnet ? 'testnet' : 'mainnet';

    this.#debugLog('PerpsController: Marking first order completed', {
      timestamp: new Date().toISOString(),
      network: currentNetwork,
    });

    this.update((state) => {
      state.hasPlacedFirstOrder[currentNetwork] = true;
    });
  }

  /**
   * Reset first-time user state for both networks
   * This is useful for testing the tutorial flow
   * Called by Reset Account feature in settings
   */
  resetFirstTimeUserState(): void {
    this.#debugLog('PerpsController: Resetting first-time user state', {
      timestamp: new Date().toISOString(),
      previousState: this.state.isFirstTimeUser,
    });

    this.update((state) => {
      state.isFirstTimeUser = {
        testnet: true,
        mainnet: true,
      };
      state.hasPlacedFirstOrder = {
        testnet: false,
        mainnet: false,
      };
    });
  }

  /**
   * Clear pending/bridging withdrawal and deposit requests
   * This is useful when users want to clear stuck pending indicators
   * Called by Reset Account feature in settings
   */
  clearPendingTransactionRequests(): void {
    this.#debugLog('PerpsController: Clearing pending transaction requests', {
      timestamp: new Date().toISOString(),
    });

    this.update((state) => {
      // Filter out pending/bridging withdrawals, keep completed for history
      state.withdrawalRequests = state.withdrawalRequests.filter(
        (req) => req.status !== 'pending' && req.status !== 'bridging',
      );

      // Filter out pending deposits, keep completed/failed for history
      state.depositRequests = state.depositRequests.filter(
        (req) => req.status !== 'pending' && req.status !== 'bridging',
      );

      // Reset withdrawal progress
      state.withdrawalProgress = {
        progress: 0,
        lastUpdated: Date.now(),
        activeWithdrawalId: null,
      };
    });
  }

  /**
   * Get saved trade configuration for a market on a venue
   *
   * @param symbol - The trading pair symbol.
   * @param providerId - Optional venue the configuration was saved for.
   * Defaults to the live effective venue, or the active/saved default venue
   * before initialization.
   * @returns The resulting string value.
   */
  getTradeConfiguration(
    symbol: string,
    providerId?: PerpsProviderType,
  ): { leverage?: number } | undefined {
    const network = this.state.isTestnet ? 'testnet' : 'mainnet';
    const provider = resolveTradeConfigProviderKey(this.state, providerId);
    if (provider === null || isUnsafeRecordKey(symbol)) {
      return undefined;
    }

    const config =
      this.state.tradeConfigurations[network]?.[provider]?.[symbol];

    if (!config?.leverage) {
      return undefined;
    }

    this.#debugLog('PerpsController: Retrieved trade config', {
      symbol,
      network,
      provider,
      leverage: config.leverage,
    });

    return { leverage: config.leverage };
  }

  /**
   * Save trade configuration for a market on a venue
   *
   * @param symbol - Market symbol
   * @param leverage - Leverage value
   * @param providerId - Optional venue to key the configuration under.
   * Defaults to the live effective venue, or the active/saved default venue
   * before initialization.
   */
  saveTradeConfiguration(
    symbol: string,
    leverage: number,
    providerId?: PerpsProviderType,
  ): void {
    const network = this.state.isTestnet ? 'testnet' : 'mainnet';
    const provider = resolveTradeConfigProviderKey(this.state, providerId);
    if (provider === null || isUnsafeRecordKey(symbol)) {
      return;
    }

    this.#debugLog('PerpsController: Saving trade configuration', {
      symbol,
      network,
      provider,
      leverage,
      timestamp: new Date().toISOString(),
    });

    this.update((state) => {
      if (!state.tradeConfigurations[network]) {
        state.tradeConfigurations[network] = {};
      }
      if (!state.tradeConfigurations[network][provider]) {
        state.tradeConfigurations[network][provider] = {};
      }

      const existingConfig =
        state.tradeConfigurations[network][provider][symbol] || {};
      state.tradeConfigurations[network][provider][symbol] = {
        ...existingConfig,
        leverage,
      };
    });
  }

  /**
   * Save pending trade configuration for a market
   * This is a temporary configuration that expires after 30 seconds.
   *
   * @param symbol - Market symbol
   * @param config - Pending trade configuration (includes optional selected payment token from Pay row)
   * @param config.amount - The amount value.
   * @param config.leverage - The leverage multiplier.
   * @param config.takeProfitPrice - The take profit price.
   * @param config.stopLossPrice - The stop loss price.
   * @param config.limitPrice - The limit price.
   * @param config.orderType - The order type.
   * @param config.reduceOnly - Whether the order may only reduce a position.
   * @param config.direction - Long or short.
   * @param config.selectedPaymentToken - The selected payment token.
   * @param providerId - Optional venue to key the configuration under.
   * Defaults to the live effective venue, or the active/saved default venue
   * before initialization.
   */
  savePendingTradeConfiguration(
    symbol: string,
    config: {
      amount?: string;
      leverage?: number;
      takeProfitPrice?: string;
      stopLossPrice?: string;
      limitPrice?: string;
      orderType?: OrderType;
      reduceOnly?: boolean;
      direction?: OrderDirection;
      /** When user used pay-with-token in PerpsPayRow: minimal token shape to restore selection */
      selectedPaymentToken?: PerpsSelectedPaymentToken | null;
    },
    providerId?: PerpsProviderType,
  ): void {
    const network = this.state.isTestnet ? 'testnet' : 'mainnet';
    const provider = resolveTradeConfigProviderKey(this.state, providerId);
    if (provider === null || isUnsafeRecordKey(symbol)) {
      return;
    }

    this.#debugLog('PerpsController: Saving pending trade configuration', {
      symbol,
      network,
      provider,
      config,
      timestamp: new Date().toISOString(),
    });

    this.update((state) => {
      if (!state.tradeConfigurations[network]) {
        state.tradeConfigurations[network] = {};
      }
      if (!state.tradeConfigurations[network][provider]) {
        state.tradeConfigurations[network][provider] = {};
      }

      const existingConfig =
        state.tradeConfigurations[network][provider][symbol] || {};
      state.tradeConfigurations[network][provider][symbol] = {
        ...existingConfig,
        pendingConfig: {
          ...config,
          timestamp: Date.now(),
        },
      };
      if (config.orderType) {
        state.selectedOrderType = config.orderType;
      }
    });
  }

  /**
   * Get pending trade configuration for a market
   * Returns undefined if config doesn't exist or has expired.
   *
   * @param symbol - Market symbol
   * @param providerId - Optional venue the configuration was saved for.
   * Defaults to the live effective venue, or the active/saved default venue
   * before initialization.
   * @returns Pending trade configuration or undefined
   */
  getPendingTradeConfiguration(
    symbol: string,
    providerId?: PerpsProviderType,
  ):
    | {
        amount?: string;
        leverage?: number;
        takeProfitPrice?: string;
        stopLossPrice?: string;
        limitPrice?: string;
        orderType?: OrderType;
        reduceOnly?: boolean;
        direction?: OrderDirection;
        selectedPaymentToken?: PerpsSelectedPaymentToken | null;
      }
    | undefined {
    const network = this.state.isTestnet ? 'testnet' : 'mainnet';
    const provider = resolveTradeConfigProviderKey(this.state, providerId);
    if (provider === null || isUnsafeRecordKey(symbol)) {
      return undefined;
    }

    const config =
      this.state.tradeConfigurations[network]?.[provider]?.[symbol]
        ?.pendingConfig;

    if (!config) {
      return undefined;
    }

    const now = Date.now();
    const age = now - config.timestamp;

    if (age > PERPS_CONSTANTS.PendingTradeConfigurationTtlMs) {
      this.#debugLog('PerpsController: Pending trade config expired', {
        symbol,
        network,
        provider,
        age,
        timestamp: config.timestamp,
      });
      // Clear expired config
      this.update((state) => {
        if (
          state.tradeConfigurations[network]?.[provider]?.[symbol]
            ?.pendingConfig
        ) {
          delete state.tradeConfigurations[network][provider][symbol]
            .pendingConfig;
        }
      });
      return undefined;
    }

    this.#debugLog('PerpsController: Retrieved pending trade config', {
      symbol,
      network,
      provider,
      config,
      age,
    });

    // Return config without timestamp
    const { timestamp, ...configWithoutTimestamp } = config;
    return configWithoutTimestamp;
  }

  /**
   * Clear pending trade configuration for a market on a venue
   *
   * @param symbol - Market symbol
   * @param providerId - Optional venue the configuration was saved for.
   * Defaults to the live effective venue, or the active/saved default venue
   * before initialization.
   */
  clearPendingTradeConfiguration(
    symbol: string,
    providerId?: PerpsProviderType,
  ): void {
    const network = this.state.isTestnet ? 'testnet' : 'mainnet';
    const provider = resolveTradeConfigProviderKey(this.state, providerId);
    if (provider === null || isUnsafeRecordKey(symbol)) {
      return;
    }

    this.#debugLog('PerpsController: Clearing pending trade configuration', {
      symbol,
      network,
      provider,
      timestamp: new Date().toISOString(),
    });

    this.update((state) => {
      if (
        state.tradeConfigurations[network]?.[provider]?.[symbol]?.pendingConfig
      ) {
        delete state.tradeConfigurations[network][provider][symbol]
          .pendingConfig;
      }
    });
  }

  /**
   * Get saved market filter preferences
   * Handles backward compatibility with legacy string format
   *
   * @returns The saved sort option ID and direction.
   */
  getMarketFilterPreferences(): {
    optionId: SortOptionId;
    direction: SortDirection;
  } {
    const pref = this.state.marketFilterPreferences;

    // Handle legacy string format (backward compatibility)
    if (typeof pref === 'string') {
      // Map legacy compound IDs to new format
      // Old format: 'priceChange-desc' or 'priceChange-asc'
      // New format: { optionId: 'priceChange', direction: 'desc'/'asc' }
      if (pref === 'priceChange-desc') {
        return {
          optionId: 'priceChange',
          direction: 'desc',
        };
      }
      if (pref === 'priceChange-asc') {
        return {
          optionId: 'priceChange',
          direction: 'asc',
        };
      }

      // Handle other simple legacy strings (e.g., 'volume', 'openInterest', etc.)
      return {
        optionId: pref,
        direction: MARKET_SORTING_CONFIG.DefaultDirection,
      };
    }

    // Return new object format or default
    return (
      pref ?? {
        optionId: MARKET_SORTING_CONFIG.DefaultSortOptionId,
        direction: MARKET_SORTING_CONFIG.DefaultDirection,
      }
    );
  }

  /**
   * Save market filter preferences
   *
   * @param optionId - Sort/filter option ID
   * @param direction - Sort direction ('asc' or 'desc')
   */
  saveMarketFilterPreferences(
    optionId: SortOptionId,
    direction: SortDirection,
  ): void {
    this.#debugLog('PerpsController: Saving market filter preferences', {
      optionId,
      direction,
      timestamp: new Date().toISOString(),
    });

    this.update((state) => {
      state.marketFilterPreferences = { optionId, direction };
    });
  }

  /**
   * Get the user's max slippage tolerance in basis points.
   *
   * @returns The configured max slippage bps, or undefined if never set (callers should default to 300 bps / 3%).
   */
  getMaxSlippage(): number | undefined {
    return this.state.maxSlippageBps;
  }

  /**
   * Set the user's max slippage tolerance in basis points.
   *
   * @param bps - Max slippage in basis points (e.g. 300 = 3%). Clamped to 10–1000, snapped to step of 10.
   */
  setMaxSlippage(bps: number): void {
    // Reject non-finite input (NaN/Infinity) so it cannot reach the order
    // path, where it would poison `getMaxSlippage` and produce a NaN limit
    // price. `Math.max(..., NaN)` returns NaN and `??` does not catch it.
    if (!Number.isFinite(bps)) {
      return;
    }
    const clamped = Math.min(
      MAX_SLIPPAGE_BOUNDS.MaxBps,
      Math.max(MAX_SLIPPAGE_BOUNDS.MinBps, bps),
    );
    const snapped =
      Math.round(clamped / MAX_SLIPPAGE_BOUNDS.StepBps) *
      MAX_SLIPPAGE_BOUNDS.StepBps;
    this.update((state) => {
      state.maxSlippageBps = snapped;
    });
  }

  /**
   * Get market-agnostic Pro order-book display preferences.
   *
   * @returns The current order-book display preferences.
   */
  getOrderBookPreferences(): OrderBookPreferences {
    return {
      ...DEFAULT_ORDER_BOOK_PREFERENCES,
      ...this.state.orderBookPreferences,
    };
  }

  /**
   * Update market-agnostic Pro order-book display preferences.
   *
   * @param patch - Partial order-book preferences to update.
   */
  setOrderBookPreferences(patch: Partial<OrderBookPreferences>): void {
    this.update((state) => {
      state.orderBookPreferences = {
        ...DEFAULT_ORDER_BOOK_PREFERENCES,
        ...state.orderBookPreferences,
        ...patch,
      };
    });
  }

  /**
   * Get the selected order type shared by every market.
   *
   * @returns The selected order type.
   */
  getSelectedOrderType(): OrderType {
    return this.state.selectedOrderType ?? DEFAULT_SELECTED_ORDER_TYPE;
  }

  /**
   * Set the selected order type shared by every market.
   *
   * @param orderType - The selected order type.
   */
  setSelectedOrderType(orderType: OrderType): void {
    this.update((state) => {
      state.selectedOrderType = orderType;
    });
  }

  /**
   * Get the number of candles shown in Lite and Pro chart viewports.
   *
   * @returns The visible candle count.
   */
  getVisibleCandleCount(): number {
    const count = this.state.visibleCandleCount;
    return Number.isFinite(count) ? count : VISIBLE_CANDLE_COUNT_CONFIG.Default;
  }

  /**
   * Set the number of candles shown in Lite and Pro chart viewports.
   *
   * @param count - Requested visible candle count.
   */
  setVisibleCandleCount(count: number): void {
    if (!Number.isFinite(count)) {
      return;
    }

    const normalized = Math.min(
      VISIBLE_CANDLE_COUNT_CONFIG.Max,
      Math.max(VISIBLE_CANDLE_COUNT_CONFIG.Min, Math.round(count)),
    );
    this.update((state) => {
      state.visibleCandleCount = normalized;
    });
  }

  /**
   * Get the user's pro-mode layout preferences (network-independent).
   *
   * @returns The current pro-mode layout preferences.
   */
  getProLayoutPreferences(): ProLayoutPreferences {
    // Merge over defaults so callers always receive a fully-populated object,
    // even if the persisted state predates one of the fields.
    return {
      ...DEFAULT_PRO_LAYOUT_PREFERENCES,
      ...this.state.proLayoutPreferences,
    };
  }

  /**
   * Update the user's pro-mode layout preferences.
   *
   * Patch-style setter: only the provided fields are updated, the rest are
   * preserved. This keeps the signature stable as new layout fields are added.
   *
   * @param patch - Partial set of pro-mode layout preferences to update.
   */
  setProLayoutPreferences(patch: Partial<ProLayoutPreferences>): void {
    this.update((state) => {
      state.proLayoutPreferences = {
        ...state.proLayoutPreferences,
        ...patch,
      };
    });
  }

  /**
   * Set the Perps interface mode (lite/pro).
   *
   * @param mode - The mode to switch to.
   */
  setPerpsMode(mode: PerpsMode): void {
    this.update((state) => {
      state.mode = mode;
    });
  }

  /**
   * Set the selected payment token for the Perps order/deposit flow.
   * Pass null or a token with description PERPS_CONSTANTS.PerpsBalanceTokenDescription to select Perps balance.
   * Only required fields (address, chainId) are stored in state; description and symbol are optional.
   *
   * @param token - The token identifier.
   */
  setSelectedPaymentToken(token: PerpsSelectedPaymentToken | null): void {
    let normalized: PerpsSelectedPaymentToken | null = null;
    if (
      token !== null &&
      token.description !== PERPS_CONSTANTS.PerpsBalanceTokenDescription
    ) {
      normalized = token;
    }

    const current = this.state.selectedPaymentToken as
      | SelectedPaymentTokenSnapshot
      | null
      | undefined;
    const initialPaymentMethod =
      current === null ||
      current === undefined ||
      current?.description === PERPS_CONSTANTS.PerpsBalanceTokenDescription
        ? 'perps_balance'
        : (current?.symbol ?? 'unknown');
    const newPaymentMethod =
      token === null ||
      token.description === PERPS_CONSTANTS.PerpsBalanceTokenDescription
        ? 'perps_balance'
        : (token.symbol ?? 'unknown');

    if (initialPaymentMethod !== newPaymentMethod) {
      this.#getMetrics().trackPerpsEvent(PerpsAnalyticsEvent.UiInteraction, {
        [PERPS_EVENT_PROPERTY.INTERACTION_TYPE]:
          PERPS_EVENT_VALUE.INTERACTION_TYPE.PAYMENT_METHOD_CHANGED,
        [PERPS_EVENT_PROPERTY.INITIAL_PAYMENT_METHOD]: initialPaymentMethod,
        [PERPS_EVENT_PROPERTY.NEW_PAYMENT_METHOD]: newPaymentMethod,
      });
    }

    let snapshot: Json | null = null;
    if (normalized !== null) {
      snapshot = {
        ...(normalized.description !== undefined && {
          description: normalized.description,
        }),
        address: normalized.address,
        chainId: normalized.chainId,
        symbol: normalized.symbol,
      } as unknown as Json;
    }

    this.update((state) => {
      state.selectedPaymentToken = snapshot;
    });
  }

  /**
   * Reset the selected payment token to Perps balance (null).
   * Call when leaving the Perps order view so the next visit defaults to Perps balance.
   */
  resetSelectedPaymentToken(): void {
    this.update((state) => {
      state.selectedPaymentToken = null;
    });
  }

  /**
   * Get saved order book grouping for a market
   *
   * @param symbol - Market symbol
   * @param providerId - Optional venue the grouping was saved for. Defaults to
   * the live effective venue (active/saved default before initialization).
   * @returns The saved grouping value or undefined if not set
   */
  getOrderBookGrouping(
    symbol: string,
    providerId?: PerpsProviderType,
  ): number | undefined {
    const network = this.state.isTestnet ? 'testnet' : 'mainnet';
    const provider = resolveTradeConfigProviderKey(this.state, providerId);
    if (provider === null || isUnsafeRecordKey(symbol)) {
      return undefined;
    }

    const grouping =
      this.state.tradeConfigurations[network]?.[provider]?.[symbol]
        ?.orderBookGrouping;

    if (grouping !== undefined) {
      this.#debugLog('PerpsController: Retrieved order book grouping', {
        symbol,
        network,
        provider,
        grouping,
      });
    }

    return grouping;
  }

  /**
   * Save order book grouping for a market on a venue
   *
   * @param symbol - Market symbol
   * @param grouping - Price grouping value
   * @param providerId - Optional venue to key the grouping under. Defaults to
   * the live effective venue (active/saved default before initialization).
   */
  saveOrderBookGrouping(
    symbol: string,
    grouping: number,
    providerId?: PerpsProviderType,
  ): void {
    const network = this.state.isTestnet ? 'testnet' : 'mainnet';
    const provider = resolveTradeConfigProviderKey(this.state, providerId);
    if (provider === null || isUnsafeRecordKey(symbol)) {
      return;
    }

    this.#debugLog('PerpsController: Saving order book grouping', {
      symbol,
      network,
      provider,
      grouping,
      timestamp: new Date().toISOString(),
    });

    this.update((state) => {
      if (!state.tradeConfigurations[network]) {
        state.tradeConfigurations[network] = {};
      }
      if (!state.tradeConfigurations[network][provider]) {
        state.tradeConfigurations[network][provider] = {};
      }

      const existingConfig =
        state.tradeConfigurations[network][provider][symbol] || {};
      state.tradeConfigurations[network][provider][symbol] = {
        ...existingConfig,
        orderBookGrouping: grouping,
      };
    });
  }

  /**
   * Get the saved margin mode (Isolated/Cross) for a market on the current
   * network. Clients should still let a venue-enforced mode take priority.
   *
   * @param symbol - Market symbol
   * @param providerId - Optional venue the mode was saved for. Defaults to the
   * live effective venue (active/saved default before initialization).
   * @returns The saved margin mode or undefined if not set
   */
  getMarginMode(
    symbol: string,
    providerId?: PerpsProviderType,
  ): MarginMode | undefined {
    const network = this.state.isTestnet ? 'testnet' : 'mainnet';
    const provider = resolveTradeConfigProviderKey(this.state, providerId);
    if (provider === null || isUnsafeRecordKey(symbol)) {
      return undefined;
    }

    return this.state.tradeConfigurations[network]?.[provider]?.[symbol]
      ?.marginMode;
  }

  /**
   * Save the margin mode (Isolated/Cross) picked for a market on a venue on
   * the current network. Values other than `isolated` or `cross` are ignored.
   *
   * @param symbol - Market symbol
   * @param marginMode - Margin mode to persist
   * @param providerId - Optional venue to key the mode under. Defaults to the
   * live effective venue (active/saved default before initialization).
   */
  saveMarginMode(
    symbol: string,
    marginMode: MarginMode,
    providerId?: PerpsProviderType,
  ): void {
    if (marginMode !== 'isolated' && marginMode !== 'cross') {
      return;
    }

    const network = this.state.isTestnet ? 'testnet' : 'mainnet';
    const provider = resolveTradeConfigProviderKey(this.state, providerId);
    if (provider === null || isUnsafeRecordKey(symbol)) {
      return;
    }

    this.#debugLog('PerpsController: Saving margin mode', {
      symbol,
      network,
      provider,
      marginMode,
    });

    this.update((state) => {
      if (!state.tradeConfigurations[network]) {
        state.tradeConfigurations[network] = {};
      }
      if (!state.tradeConfigurations[network][provider]) {
        state.tradeConfigurations[network][provider] = {};
      }

      const existingConfig =
        state.tradeConfigurations[network][provider][symbol] || {};
      state.tradeConfigurations[network][provider][symbol] = {
        ...existingConfig,
        marginMode,
      };
    });
  }

  /**
   * Toggle watchlist status for a market.
   *
   * Updates local state immediately (optimistic UI) and then syncs the new
   * watchlist to AuthenticatedUserStorageService.  If the remote write fails,
   * the local state is reverted so it stays consistent with AUS.
   *
   * When the user is unauthenticated, or the active provider is not yet
   * supported by the AUS schema, the controller continues operating with
   * local-persisted state only — no error is surfaced to the caller.
   *
   * Watchlist markets are stored per network (testnet/mainnet).
   *
   * @param symbol - The trading pair symbol.
   * @param marketKey - Optional cross-venue key for a grouped market.
   * @param venues - Original rows from the group, used to match a legacy favorite.
   * @param legacyProvider - Venue that owned saved symbols before grouping.
   */
  async toggleWatchlistMarket(
    symbol: string,
    marketKey?: string,
    venues?: readonly PerpsMarketData[],
    legacyProvider?: PerpsProviderType,
  ): Promise<void> {
    const references = this.#getWatchlistReferences(
      symbol,
      marketKey,
      venues,
      legacyProvider,
    );
    const [reference] = references;
    const currentNetwork = this.state.isTestnet ? 'testnet' : 'mainnet';
    const currentWatchlist = this.state.watchlistMarkets[currentNetwork];
    const isWatchlisted = references.some((entry) =>
      currentWatchlist.includes(entry),
    );

    this.#debugLog('PerpsController: Toggling watchlist market', {
      timestamp: new Date().toISOString(),
      network: currentNetwork,
      symbol,
      action: isWatchlisted ? 'remove' : 'add',
    });

    // Step 1: Optimistic local state update — UI reflects change immediately.
    this.update((state) => {
      if (isWatchlisted) {
        state.watchlistMarkets[currentNetwork] = currentWatchlist.filter(
          (marketSymbol) => !references.includes(marketSymbol),
        );
      } else {
        state.watchlistMarkets[currentNetwork] = [
          ...currentWatchlist,
          reference,
        ];
      }
    });
    for (const edits of this.#watchlistEditsDuringHydration) {
      for (const entry of references) {
        edits.push({
          network: currentNetwork,
          symbol: entry,
          add: !isWatchlisted && entry === reference,
        });
      }
    }
    const toggle = Symbol(reference);
    const toggleKey = (entry: string): string => `${currentNetwork}:${entry}`;
    // References with no pending write reflect remote storage.
    const settledReferences = references.filter(
      (entry) => !this.#pendingWatchlistToggles.has(toggleKey(entry)),
    );
    for (const entry of references) {
      this.#pendingWatchlistToggles.set(toggleKey(entry), toggle);
    }
    const isLatestToggle = (entry: string): boolean =>
      this.#pendingWatchlistToggles.get(toggleKey(entry)) === toggle;

    this.#getMetrics().trackPerpsEvent(PerpsAnalyticsEvent.UiInteraction, {
      [PERPS_EVENT_PROPERTY.INTERACTION_TYPE]:
        PERPS_EVENT_VALUE.INTERACTION_TYPE.FAVORITE_TOGGLED,
      [PERPS_EVENT_PROPERTY.ASSET]: symbol,
      [PERPS_EVENT_PROPERTY.ACTION_TYPE]: isWatchlisted
        ? PERPS_EVENT_VALUE.ACTION_TYPE.UNFAVORITE_MARKET
        : PERPS_EVENT_VALUE.ACTION_TYPE.FAVORITE_MARKET,
      [PERPS_EVENT_PROPERTY.FAVORITES_COUNT]:
        this.state.watchlistMarkets[currentNetwork].length,
    });

    // Step 2: Persist to AUS; revert local state if the write fails.
    // Enqueue behind #ausQueue so that:
    //   - concurrent toggles serialize their GET-merge-PUT sequences, and
    //   - any in-flight init hydration completes before we issue a write.
    try {
      await new Promise<void>((resolve, reject) => {
        this.#ausQueue = this.#ausQueue
          .then(() => this.#persistWatchlistToRemote(currentNetwork))
          .then(resolve, reject)
          // Swallow the error on the queue chain so later operations can run.
          .catch(() => undefined);
      });
    } catch (error) {
      this.#logError(
        ensureError(error, 'PerpsController.toggleWatchlistMarket'),
        this.#getErrorContext('toggleWatchlistMarket', {
          symbol,
          network: currentNetwork,
          action: isWatchlisted ? 'remove' : 'add',
        }),
      );
      // Undo only this toggle. The list may have changed since it was made
      // (hydration, other toggles), so restoring the earlier snapshot would
      // discard those changes.
      const deferred = this.#deferredWatchlistRestores.get(toggle) ?? [];
      const unpersisted = this.#unpersistedWatchlistAdds.get(toggle);
      this.update((state) => {
        if (!isWatchlisted && isLatestToggle(reference)) {
          state.watchlistMarkets[currentNetwork] = state.watchlistMarkets[
            currentNetwork
          ].filter((marketSymbol) => marketSymbol !== reference);
        }
        // A newer toggle of any alias owns the market's state now; restoring
        // the other aliases would save the market twice. It restores them
        // only if its own write fails too.
        const newerToggle = [
          ...references,
          ...deferred.flatMap(({ entries }) => entries),
        ]
          .map((entry) => this.#pendingWatchlistToggles.get(toggleKey(entry)))
          .find((pending) => pending !== undefined && pending !== toggle);
        if (newerToggle) {
          const newerUnpersisted = new Set([
            ...(this.#unpersistedWatchlistAdds.get(newerToggle) ?? []),
            ...(unpersisted ?? []),
            ...(isWatchlisted ? [] : [reference]),
          ]);
          if (newerUnpersisted.size > 0) {
            this.#unpersistedWatchlistAdds.set(newerToggle, newerUnpersisted);
          }
          // Hand over only what remote storage still holds.
          this.#deferredWatchlistRestores.set(newerToggle, [
            ...(isWatchlisted
              ? [{ entries: settledReferences, snapshot: currentWatchlist }]
              : []),
            ...deferred,
            ...(this.#deferredWatchlistRestores.get(newerToggle) ?? []),
          ]);
          return;
        }
        const restores = isWatchlisted
          ? [
              {
                entries: references.filter((entry) => !unpersisted?.has(entry)),
                snapshot: currentWatchlist,
              },
              ...deferred,
            ]
          : deferred;
        const watchlist = state.watchlistMarkets[currentNetwork];
        for (const { entries, snapshot } of restores) {
          for (const [index, entry] of snapshot.entries()) {
            if (entries.includes(entry) && !watchlist.includes(entry)) {
              watchlist.splice(Math.min(index, watchlist.length), 0, entry);
            }
          }
        }
      });
    } finally {
      this.#deferredWatchlistRestores.delete(toggle);
      this.#unpersistedWatchlistAdds.delete(toggle);
      for (const entry of references) {
        if (isLatestToggle(entry)) {
          this.#pendingWatchlistToggles.delete(toggleKey(entry));
        }
      }
    }
  }

  /**
   * The reference a watchlist toggle saves, followed by the aliases it matches.
   * A watchlist synced to AUS is shared with clients that match by symbol, so
   * there the venue symbol is saved and the market key is only an alias.
   *
   * @param symbol - The trading pair symbol.
   * @param marketKey - Optional cross-venue key for a grouped market.
   * @param venues - Original rows from the group.
   * @param legacyProvider - Venue that owned saved symbols before grouping.
   * @returns The saved reference and its aliases.
   */
  #getWatchlistReferences(
    symbol: string,
    marketKey?: string,
    venues?: readonly PerpsMarketData[],
    legacyProvider?: PerpsProviderType,
  ): string[] {
    const references = getPerpsWatchlistReferences(
      symbol,
      marketKey,
      venues,
      legacyProvider,
    );
    if (!marketKey || !resolveWatchlistExchangeKey(this.state.activeProvider)) {
      return references;
    }
    const [venueReference] = getPerpsWatchlistReferences(
      symbol,
      undefined,
      venues,
      legacyProvider,
    );
    return [
      venueReference,
      ...references.filter((entry) => entry !== venueReference),
    ];
  }

  /**
   * Check if a market is in the watchlist on the current network
   *
   * @param symbol - The trading pair symbol.
   * @param marketKey - Optional cross-venue key for a grouped market.
   * @param venues - Original rows from the group, used to match a legacy favorite.
   * @param legacyProvider - Venue that owned saved symbols before grouping.
   * @returns Whether the reference is saved.
   */
  isWatchlistMarket(
    symbol: string,
    marketKey?: string,
    venues?: readonly PerpsMarketData[],
    legacyProvider?: PerpsProviderType,
  ): boolean {
    const currentNetwork = this.state.isTestnet ? 'testnet' : 'mainnet';
    return this.#getWatchlistReferences(
      symbol,
      marketKey,
      venues,
      legacyProvider,
    ).some((reference) =>
      this.state.watchlistMarkets[currentNetwork].includes(reference),
    );
  }

  /**
   * Get all watchlist markets for the current network
   *
   * @returns Saved market references for the current network.
   */
  getWatchlistMarkets(): string[] {
    const currentNetwork = this.state.isTestnet ? 'testnet' : 'mainnet';
    return this.state.watchlistMarkets[currentNetwork];
  }

  /**
   * Record that the user viewed a market.
   *
   * The market reference is prepended to the per-network recently-viewed list (newest-first).
   * Any existing entry for the same reference, or for its legacy alias, is
   * removed first so there are no duplicates. The list is then capped at
   * PERPS_CONSTANTS.RecentlyViewedMarketsLimit.
   *
   * @param symbol - The trading pair symbol (e.g. 'BTC', 'ETH', 'xyz:TSLA').
   * @param marketKey - Optional cross-venue key for a grouped market.
   * @param venues - Original rows from the group, used to match a legacy entry.
   * @param legacyProvider - Venue that owned saved symbols before grouping.
   */
  recordMarketViewed(
    symbol: string,
    marketKey?: string,
    venues?: readonly PerpsMarketData[],
    legacyProvider?: PerpsProviderType,
  ): void {
    const references = getPerpsWatchlistReferences(
      symbol,
      marketKey,
      venues,
      legacyProvider,
    );
    const [reference] = references;
    const currentNetwork = this.state.isTestnet ? 'testnet' : 'mainnet';
    const now = Date.now();

    this.update((state) => {
      const current = state.recentlyViewedMarkets[currentNetwork].filter(
        (entry) => !references.includes(entry.symbol),
      );
      state.recentlyViewedMarkets[currentNetwork] = [
        { symbol: reference, viewedAt: now },
        ...current,
      ].slice(0, PERPS_CONSTANTS.RecentlyViewedMarketsLimit);
    });
  }

  /**
   * Get recently viewed markets for the current network.
   *
   * Returns up to PERPS_CONSTANTS.RecentlyViewedMarketsLimit references, ordered
   * newest-first, filtered to entries within the last
   * PERPS_CONSTANTS.RecentlyViewedMarketsTtlMs (24 hours). Returns an empty
   * array when no qualifying entries exist.
   *
   * @returns Ordered array of saved market references.
   */
  getRecentlyViewedMarkets(): string[] {
    const currentNetwork = this.state.isTestnet ? 'testnet' : 'mainnet';
    const cutoff = Date.now() - PERPS_CONSTANTS.RecentlyViewedMarketsTtlMs;

    return this.state.recentlyViewedMarkets[currentNetwork]
      .filter((entry) => entry.viewedAt > cutoff)
      .map((entry) => entry.symbol)
      .slice(0, PERPS_CONSTANTS.RecentlyViewedMarketsLimit);
  }

  /**
   * Writes the current local watchlist to AuthenticatedUserStorageService
   * using a read-merge-write strategy to avoid overwriting other preferences.
   *
   * Skips silently when:
   * - The active provider has no AUS exchange key (e.g. `'aggregated'`).
   * - The remote preferences blob does not yet exist (returns `null` / 404).
   *   In that case, `NotificationServicesController.createOnChainTriggers` is
   *   the canonical owner that creates the initial blob.
   * - The host does not provide the AUS read or write action. Local state is
   *   then the only copy of the change. With the read but not the write, the
   *   next hydration from AUS (the source of truth) queued after the toggle
   *   replaces it. Every initialization hydrates: `init()` (including after
   *   `disconnect()`), `toggleTestnet()` and `switchProvider()`. A hydration
   *   already queued or in flight when the toggle is made keeps it.
   *
   * Throws on remote write failure so the caller can decide whether to revert.
   *
   * @param network - Which network's list to sync ('testnet' | 'mainnet').
   */
  async #persistWatchlistToRemote(
    network: 'testnet' | 'mainnet',
  ): Promise<void> {
    const exchangeKey = resolveWatchlistExchangeKey(this.state.activeProvider);
    if (!exchangeKey) {
      this.#debugLog(
        'PerpsController: Skipping AUS watchlist sync — provider not mapped',
        { activeProvider: this.state.activeProvider },
      );
      return;
    }

    let prefs: NotificationPreferences | null;
    try {
      prefs = await this.messenger.call(
        'AuthenticatedUserStorageService:getNotificationPreferences',
      );
    } catch (error) {
      if (
        !isMissingActionHandlerError(
          error,
          'AuthenticatedUserStorageService:getNotificationPreferences',
        )
      ) {
        throw error;
      }
      this.#debugLog(
        'PerpsController: Skipping AUS watchlist write — AuthenticatedUserStorageService not provided',
        { exchangeKey, network },
      );
      return;
    }

    if (!prefs) {
      this.#debugLog(
        'PerpsController: Skipping AUS watchlist write — preferences blob not yet initialised',
        { exchangeKey, network },
      );
      return;
    }

    const existingWatchlist: PerpsWatchlistMarkets = prefs.perps
      .watchlistMarkets ?? {
      hyperliquid: { testnet: [], mainnet: [] },
    };

    const nextWatchlistMarkets: PerpsWatchlistMarkets = {
      ...existingWatchlist,
      [exchangeKey]: {
        ...existingWatchlist[exchangeKey],
        [network]: this.state.watchlistMarkets[network].filter(
          isSharedPerpsMarketReference,
        ),
      },
    };

    const nextPrefs: NotificationPreferences = {
      ...prefs,
      perps: {
        ...prefs.perps,
        watchlistMarkets: nextWatchlistMarkets,
      },
    };

    try {
      await this.messenger.call(
        'AuthenticatedUserStorageService:putNotificationPreferences',
        nextPrefs,
      );
    } catch (error) {
      if (
        !isMissingActionHandlerError(
          error,
          'AuthenticatedUserStorageService:putNotificationPreferences',
        )
      ) {
        throw error;
      }
      this.#debugLog(
        'PerpsController: Skipping AUS watchlist write — AuthenticatedUserStorageService not provided',
        { exchangeKey, network },
      );
      return;
    }

    this.#debugLog('PerpsController: Watchlist synced to AUS', {
      exchangeKey,
      network,
      count: this.state.watchlistMarkets[network].length,
    });
  }

  /**
   * Hydrates `state.watchlistMarkets` from AuthenticatedUserStorageService on
   * controller initialisation.
   *
   * AUS is the source of truth; local state is used as an offline cache.
   * Toggles made since the hydration was queued are applied on top of the
   * remote watchlist rather than overwritten by it.
   * This method also handles the one-time migration from local-only state to
   * AUS for users who had a watchlist before AUS sync was introduced.
   *
   * All remote errors are swallowed so a transient network failure does not
   * block the rest of `init()`.
   *
   * @param editsDuringHydration - Toggles recorded since this hydration was
   * queued; the caller registers and removes the list.
   */
  async #syncWatchlistFromRemote(
    editsDuringHydration: WatchlistEdit[],
  ): Promise<void> {
    const exchangeKey = resolveWatchlistExchangeKey(this.state.activeProvider);
    if (!exchangeKey) {
      this.#debugLog(
        'PerpsController: Skipping AUS watchlist hydration — provider not mapped',
        { activeProvider: this.state.activeProvider },
      );
      return;
    }

    try {
      let prefs: NotificationPreferences | null;
      try {
        prefs = await this.messenger.call(
          'AuthenticatedUserStorageService:getNotificationPreferences',
        );
      } catch (error) {
        if (
          !isMissingActionHandlerError(
            error,
            'AuthenticatedUserStorageService:getNotificationPreferences',
          )
        ) {
          throw error;
        }
        this.#debugLog(
          'PerpsController: AuthenticatedUserStorageService not provided — using local watchlist',
        );
        return;
      }

      if (!prefs) {
        this.#debugLog(
          'PerpsController: No AUS preferences blob — using local watchlist',
        );
        return;
      }

      const remoteExchangeWatchlist =
        prefs.perps.watchlistMarkets?.[exchangeKey];

      // AUS is the source of truth: an absent exchange key means this device
      // has not been migrated yet — push any local favorites up once.
      // A present key (even with empty arrays) must be honored as-is,
      // including an intentional remote clear.
      if (remoteExchangeWatchlist === undefined) {
        // Blob exists but has no watchlist for this exchange yet.
        // If local state has any markets, push them up as a one-time migration.
        const { testnet, mainnet } = this.state.watchlistMarkets;
        const hasLocalMarkets = testnet.length > 0 || mainnet.length > 0;

        if (hasLocalMarkets) {
          this.#debugLog('PerpsController: Migrating local watchlist to AUS', {
            exchangeKey,
            testnetCount: testnet.length,
            mainnetCount: mainnet.length,
          });
          // Push testnet and mainnet together via a single read-merge-write.
          // Start from existing remote watchlistMarkets (or empty fallback) so
          // that other exchanges already stored in AUS are not overwritten.
          const existingWatchlist: PerpsWatchlistMarkets = prefs.perps
            .watchlistMarkets ?? {
            hyperliquid: { testnet: [], mainnet: [] },
          };
          const nextWatchlistMarkets: PerpsWatchlistMarkets = {
            ...existingWatchlist,
            [exchangeKey]: {
              testnet: testnet.filter(isSharedPerpsMarketReference),
              mainnet: mainnet.filter(isSharedPerpsMarketReference),
            },
          };
          const nextPrefs: NotificationPreferences = {
            ...prefs,
            perps: {
              ...prefs.perps,
              watchlistMarkets: nextWatchlistMarkets,
            },
          };
          try {
            await this.messenger.call(
              'AuthenticatedUserStorageService:putNotificationPreferences',
              nextPrefs,
            );
          } catch (error) {
            if (
              !isMissingActionHandlerError(
                error,
                'AuthenticatedUserStorageService:putNotificationPreferences',
              )
            ) {
              throw error;
            }
            this.#debugLog(
              'PerpsController: Skipping AUS watchlist migration — putNotificationPreferences not provided',
              { exchangeKey },
            );
            return;
          }
          this.#debugLog('PerpsController: Local watchlist migrated to AUS', {
            exchangeKey,
          });
        }
      } else {
        // AUS has an entry for this exchange — hydrate local state from it,
        // keeping any toggle made while the read was in flight.
        const hydrated = applyWatchlistEdits(
          remoteExchangeWatchlist,
          editsDuringHydration,
        );
        // AUS holds only bare symbols; keep the local keyed and venue entries.
        this.update((state) => {
          for (const network of ['testnet', 'mainnet'] as const) {
            const localOnly = state.watchlistMarkets[network].filter(
              (entry) =>
                !isSharedPerpsMarketReference(entry) &&
                !hydrated[network].includes(entry),
            );
            state.watchlistMarkets[network] = [
              ...hydrated[network],
              ...localOnly,
            ];
          }
        });
        this.#debugLog('PerpsController: Watchlist hydrated from AUS', {
          exchangeKey,
          testnetCount: hydrated.testnet.length,
          mainnetCount: hydrated.mainnet.length,
          replayedToggles: editsDuringHydration.length,
        });
      }
    } catch (error) {
      this.#logError(
        ensureError(error, 'PerpsController.syncWatchlistFromRemote'),
        this.#getErrorContext('syncWatchlistFromRemote'),
      );
    }
  }

  /**
   * Report an order to notify-perps with retry (non-blocking).
   * Hyperliquid orders go to the orders endpoint (DataLakeService). Lighter
   * orders enroll the account for notifications instead and never reach it.
   *
   * @param params - The operation parameters.
   * @param params.action - The order action.
   * @param params.symbol - The trading pair symbol.
   * @param params.providerId - The venue that executed the order, when known.
   * @param params.slPrice - The stop loss price.
   * @param params.tpPrice - The take profit price.
   * @param params.retryCount - Internal retry counter.
   * @param params._traceId - Internal trace ID.
   * @param provider - The provider that executed the order.
   * @param ownership - The account and network the placement ran on, for a
   * report deferred to a later event: the report carries them instead of the
   * selected ones, and is skipped when the selected account has changed.
   * @returns Whether the report was sent successfully, with an optional error message.
   */
  protected async reportOrderToDataLake(
    params: {
      action: 'open' | 'close';
      symbol: string;
      providerId?: PerpsProviderType;
      slPrice?: number;
      tpPrice?: number;
      retryCount?: number;
      _traceId?: string;
    },
    provider: PerpsProvider,
    ownership?: { isTestnet: boolean; userAddress?: string },
  ): Promise<{ success: boolean; error?: string }> {
    // A deferred report belongs to the placement's account and network, not
    // to whoever is selected when it finally fires: a testnet order must
    // never reach the production endpoint, and an order must not be
    // reported under an account that did not place it.
    const isTestnet = ownership ? ownership.isTestnet : this.state.isTestnet;
    if (
      ownership?.userAddress !== undefined &&
      getSelectedEvmAccountFromMessenger(
        this.messenger,
      )?.address.toLowerCase() !== ownership.userAddress
    ) {
      this.#logError(
        new Error('Skipped order report: selected account changed'),
      );
      return {
        success: false,
        error: 'Selected account changed since placement',
      };
    }
    if (params.providerId === 'lighter') {
      return this.#lighterNotificationEnrollmentService.enroll({
        isTestnet: isProviderOnTestnet('lighter', isTestnet),
        getAccountIndex: async () => {
          if (!provider.getNotificationAccountIndex) {
            throw new Error(
              'Provider does not support notification enrollment',
            );
          }
          return provider.getNotificationAccountIndex();
        },
      });
    }
    return this.#dataLakeService.reportOrder({
      action: params.action,
      symbol: params.symbol,
      slPrice: params.slPrice,
      tpPrice: params.tpPrice,
      isTestnet,
      context: this.#createServiceContext('reportOrderToDataLake', {}),
      retryCount: params.retryCount,
      _traceId: params._traceId,
    });
  }

  /**
   * Check if the controller is currently reinitializing
   *
   * @returns true if providers are being reinitialized
   */
  public isCurrentlyReinitializing(): boolean {
    return this.#isReinitializing;
  }
}
