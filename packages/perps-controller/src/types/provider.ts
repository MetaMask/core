import type { Hex } from '@metamask/byte-utils';
import type { CaipAccountId } from '@metamask/utils';

import type { CandlePeriod } from '../constants/chartConfig.js';
import type { PerpsErrorDetails } from '../errors.js';
import type { PerpsErrorCode } from '../perpsErrorCodes.js';
import type {
  PerpsAccess,
  PerpsEnrollment,
  PerpsVenueAccess,
} from './access.js';
import type {
  AccountState,
  GetAccountStateParams,
  GetAccountSupportParams,
  GetExchangeAccountStatusParams,
  PerpsAccountSupport,
} from './account.js';
import type { RawLedgerUpdate, UserHistoryItem } from './activity.js';
import type {
  ChaseOrder,
  GetChaseOrderOwnershipParams,
  GetScalePriceLadderParams,
  PerpsChaseOrderOwnership,
  PerpsScalePriceLadder,
  ReconcileChaseOrderCancellationParams,
  ReconcileChaseOrderCancellationResult,
  ScaleOrderGroup,
  TwapOrder,
} from './advancedOrders.js';
import type {
  GetOrderCapabilitiesParams,
  PerpsOrderCapabilities,
} from './capabilities.js';
import type {
  LiveDataConfig,
  ToggleTestnetResult,
} from './controllerConfig.js';
import type {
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
} from './depositBuilders.js';
import type { ExchangeAccountStatus } from './exchangeAccountStatus.js';
import type {
  FeeCalculationParams,
  FeeCalculationResult,
  PerpsFeeResolution,
} from './fees.js';
import type {
  AssetRoute,
  DepositParams,
  GetSupportedPathsParams,
  WithdrawParams,
  WithdrawResult,
} from './funds.js';
import type {
  GetAvailableDexsParams,
  GetMarketsParams,
  GetPublicTradesParams,
  MarketInfo,
  PerpsMarketData,
} from './markets.js';
import type {
  AttachedOrderGroup,
  BatchCancelChase,
  BatchCancelOrdersParams,
  CancelOrderParams,
  CancelOrderResult,
  CancelOrdersResult,
  EditOrderParams,
  Order,
  OrderFill,
  OrderParams,
  OrderResult,
} from './orders.js';
import type { CandleData } from './perps-types.js';
import type {
  ClosePositionParams,
  ClosePositionsParams,
  ClosePositionsResult,
  MarginResult,
  Position,
  ReplacePositionTPSLLegParams,
  UpdateMarginParams,
  UpdatePositionTPSLParams,
} from './positions.js';
import type {
  Funding,
  GetFundingParams,
  GetHistoricalPortfolioParams,
  GetOrFetchFillsParams,
  GetOrderFillsParams,
  GetOrdersParams,
  GetPositionsParams,
  GetUserDataSnapshotParams,
  HistoricalPortfolioResult,
  PerpsReadOptions,
  PerpsUserDataSnapshot,
} from './reads.js';
import type {
  PerpsPendingManualRecovery,
  PerpsRecoveredDispatch,
  PerpsRecoveryProtectionResult,
  PerpsRecoveryVenueReview,
  ResolveRecoveryProtectionParams,
} from './recovery.js';
import type {
  CrossLiquidationEstimate,
  EstimateCrossLiquidationParams,
  GetMarginAdjustmentLimitsParams,
  GetMarginModeLockParams,
  LiquidationPriceParams,
  MaintenanceMarginParams,
  MarginAdjustmentLimits,
  PerpsMarginModeLock,
  PositionModifyPreviewParams,
  PositionModifyPreviewResult,
} from './risk.js';
import type {
  PerpsProviderHealth,
  PublicTrade,
  SubscribeAccountParams,
  SubscribeAvailableToTradeParams,
  SubscribeCandlesParams,
  SubscribeChaseOrderChangesParams,
  SubscribeConnectionLatencyParams,
  SubscribeMarginAdjustmentLimitsParams,
  SubscribeMarketChangesParams,
  SubscribeOICapsParams,
  SubscribeOrderBookParams,
  SubscribeOrderFillsParams,
  SubscribeOrdersParams,
  SubscribePositionsParams,
  SubscribePricesParams,
  SubscribePublicTradesParams,
  SubscribeTradingAgentValidityParams,
  SubscribeTwapOrdersParams,
  WebSocketConnectionState,
} from './streams.js';

/** Identifier of a registered Perps venue. */
export type PerpsProviderType = 'hyperliquid' | 'lighter';

export type InitializeResult = {
  success: boolean;
  error?: string;
  /** Stable classification when initialization fails. */
  errorCode?: PerpsErrorCode;
  /** Provider-tagged details. Raw venue text is excluded. */
  errorDetails?: PerpsErrorDetails;
  chainId?: string;
};

export type ReadyToTradeResult = {
  ready: boolean;
  error?: string;
  /** Stable classification when the readiness check fails. */
  errorCode?: PerpsErrorCode;
  /** Provider-tagged details. Raw venue text is excluded. */
  errorDetails?: PerpsErrorDetails;
  walletConnected?: boolean;
  networkSupported?: boolean;
  authenticatedAddress?: string;
};

export type DisconnectResult = {
  success: boolean;
  error?: string;
  /** Stable classification when disconnect fails. */
  errorCode?: PerpsErrorCode;
  /** Provider-tagged details. Raw venue text is excluded. */
  errorDetails?: PerpsErrorDetails;
};

export type PerpsProvider = {
  /** Local durable Scale inventory; unsupported providers omit the methods. */
  getScaleOrderGroups?(): Promise<ScaleOrderGroup[]>;
  /** Explicit read-only venue reconciliation, without placement replay. */
  reviewScaleOrderGroups?(params?: {
    providerId?: PerpsProviderType;
  }): Promise<ScaleOrderGroup[]>;

  readonly protocolId: string;

  /** Whether this provider routes individual requests by `providerId`. */
  readonly routesOrdersByProviderId?: boolean;

  /**
   * Return whether the selected account can submit actions through this
   * provider. Providers that omit this hook are treated as supported.
   */
  getAccountSupport?(
    params?: GetAccountSupportParams,
  ): Promise<PerpsAccountSupport>;

  /**
   * Check a wallet’s venue registration once, without signing.
   * Defaults to the active session account when `params.address` is omitted.
   * Omit this hook for venues with no registration step.
   */
  getExchangeAccountStatus?(
    params: GetExchangeAccountStatusParams,
  ): Promise<ExchangeAccountStatus>;

  /** Build the calls and collateral descriptor for a deposit. Optional. */
  getDepositDescriptor?(
    params: DepositDescriptorParams,
  ): PerpsDepositDescriptor;

  /** Build the collateral descriptor for a withdrawal. Optional. */
  getWithdrawRequiredAsset?(
    params: WithdrawRequiredAssetParams,
  ): PerpsWithdrawRequiredAssetDescriptor;

  /** Update a deposit confirmation for a new amount. Optional. */
  updateDepositAmount?(
    params: UpdateDepositAmountParams,
  ): PerpsDepositAmountUpdateResult;

  /** Check whether a confirmation creates a venue account. Optional. */
  isDepositAccountCreation?(
    params: IsDepositAccountCreationParams,
  ): IsDepositAccountCreationResult;

  /** Calculate the maximum deposit for the available collateral. Optional. */
  getMaxDepositAmount?(
    params: GetMaxDepositAmountParams,
  ): GetMaxDepositAmountResult;

  /**
   * Return order capabilities for the provider/market route. Providers may
   * omit this hook; the controller then reports capabilities as unavailable.
   */
  getOrderCapabilities?(
    params: GetOrderCapabilitiesParams,
  ): Promise<PerpsOrderCapabilities>;

  /**
   * Return the margin mode the market is currently locked to by an open
   * position or resting order. Providers may omit this hook; the controller
   * then reports the lock as unavailable.
   *
   * @param params - Market and optional provider route.
   * @returns The current lock, or a typed unavailable result.
   */
  getMarginModeLock?(
    params: GetMarginModeLockParams,
  ): Promise<PerpsMarginModeLock>;

  /**
   * Stream an isolated position's margin adjustment limits from the
   * provider's live account and position streams, without venue reads.
   * The callback receives the current limits at once, then each change.
   * Providers without it are reported as `unavailable`/`provider`.
   *
   * @param params - Market, optional route, callback and error handler.
   * @returns A cleanup function to unsubscribe.
   */
  subscribeToMarginAdjustmentLimits?(
    params: SubscribeMarginAdjustmentLimitsParams,
  ): () => void;

  /**
   * Stream the round trip of the provider's WebSocket keepalive, in whole
   * milliseconds, measured on the keepalive the transport already sends.
   * Providers without one never call back.
   *
   * @param params - Callback and error handler.
   * @returns A cleanup function to unsubscribe.
   */
  subscribeToConnectionLatency?(
    params: SubscribeConnectionLatencyParams,
  ): () => void;

  /**
   * Report whether the account's trading agent is valid for the venue. The
   * callback receives one read at once, then a new value on events only: an
   * agent set or cleared, a venue rejection of the agent, and the agent's
   * `validUntil` expiry (one timeout at the deadline). Providers without it
   * have no agent step, and the controller reports `not_required`.
   *
   * @param params - Optional account and route, callback and error handler.
   * @returns A cleanup function to unsubscribe.
   */
  subscribeToTradingAgentValidity?(
    params: SubscribeTradingAgentValidityParams,
  ): () => void;

  /**
   * Return how much margin an isolated position can take in and release.
   * Providers may omit this hook; the controller then reports the limits as
   * unavailable.
   *
   * @param params - Market and optional provider route.
   * @returns The limits, or a typed unavailable result.
   */
  getMarginAdjustmentLimits?(
    params: GetMarginAdjustmentLimitsParams,
  ): Promise<MarginAdjustmentLimits>;

  /**
   * Normalize a Scale ladder using the selected provider's venue rules.
   *
   * @param params - Market, ladder bounds, count, optional sizing and provider route.
   * @returns Provider-normalized prices with sizingPreview when supported, or a typed unavailable result.
   * @throws When bounds or sizing violate the provider's venue rules.
   */
  getScalePriceLadder?(
    params: GetScalePriceLadderParams,
  ): Promise<PerpsScalePriceLadder>;

  /**
   * Apply the venue access resolved for the selected wallet. `null` means the
   * access feature is off.
   *
   * @param access - Resolved access, or null.
   */
  setAccess?(access: PerpsAccess | null): void;

  /**
   * Read a wallet's enrollment in a program venue served by this provider.
   *
   * @param address - Wallet address.
   * @param venue - Program venue.
   * @returns The wallet's state on that venue.
   */
  getEnrollment?(
    address: Hex,
    venue: PerpsVenueAccess,
  ): Promise<PerpsEnrollment>;

  // Unified asset and route information
  getDepositRoutes(params?: GetSupportedPathsParams): AssetRoute[]; // Assets and their deposit routes
  getWithdrawalRoutes(params?: GetSupportedPathsParams): AssetRoute[]; // Assets and their withdrawal routes

  // Trading operations → Redux (persisted, optimistic updates)
  placeOrder(params: OrderParams): Promise<OrderResult>;
  editOrder(params: EditOrderParams): Promise<OrderResult>;
  cancelOrder(params: CancelOrderParams): Promise<CancelOrderResult>;
  cancelOrders?(params: BatchCancelOrdersParams): Promise<CancelOrdersResult>; // Optional: batch cancel for protocols that support it
  getTwapOrders?(): Promise<TwapOrder[]>;
  /**
   * Resolve the venue account index the client enrolls for notifications.
   * Optional: only providers whose notification events are keyed by account
   * index (Lighter) implement it.
   */
  getNotificationAccountIndex?(): Promise<number>;
  /**
   * Stream TWAP lifecycle updates, with slice fills. Optional: providers
   * without a native TWAP push channel omit it.
   */
  subscribeToTwapOrders?(params: SubscribeTwapOrdersParams): () => void;
  getChaseOrders?(): Promise<ChaseOrder[]>;
  /** Account-scoped local handles routable by batch cancel, including sessions between children.
   * On partial discovery, OrderDiscoveryError.chases retains the known handles. */
  getChaseOrdersForBatchCancel?(
    venues?: ReadonlySet<PerpsProviderType>,
  ): Promise<BatchCancelChase[]>;
  /**
   * Call back when a chase of the selected account was placed, re-priced,
   * filled or ended, so `getChaseOrders` is read on changes instead of on a
   * timer. Providers without chases omit it.
   */
  subscribeToChaseOrderChanges?(
    params: SubscribeChaseOrderChangesParams,
  ): () => void;
  /**
   * Call back when the venue's own push shows that a market was listed or
   * delisted, so `getMarkets` is read on changes instead of on a timer.
   * Providers whose stream cannot show it omit it.
   */
  subscribeToMarketChanges?(params: SubscribeMarketChangesParams): () => void;
  /** Pure local observation; no signing, transport, continuation or durable writes. */
  getChaseOrderOwnership?(
    params: GetChaseOrderOwnershipParams,
  ): Promise<PerpsChaseOrderOwnership>;
  /** Observe an exact retained cancellation without signing or dispatching a successor. */
  reconcileChaseOrderCancellation?(
    params: ReconcileChaseOrderCancellationParams,
  ): Promise<ReconcileChaseOrderCancellationResult>;
  suspendChaseOrders?(): Promise<ChaseOrder[]>;
  closePosition(params: ClosePositionParams): Promise<OrderResult>;
  closePositions?(params: ClosePositionsParams): Promise<ClosePositionsResult>; // Optional: batch close for protocols that support it
  /**
   * Discover close targets without requiring display margin.
   *
   * @internal
   */
  getClosePositionTargets?(): Promise<
    Pick<ClosePositionParams, 'symbol' | 'expectedAccountId'>[]
  >;
  updatePositionTPSL(params: UpdatePositionTPSLParams): Promise<OrderResult>;
  /**
   * Replace one TP/SL leg of a position and leave the other leg untouched. The
   * new leg protects the whole position. A provider that cannot do this from
   * its venue rejects with `TPSL_LEG_REPLACE_UNSUPPORTED` before any write;
   * callers treat a provider without this method the same way.
   */
  replacePositionTPSLLeg?(
    params: ReplacePositionTPSLLegParams,
  ): Promise<OrderResult>;
  updateMargin(params: UpdateMarginParams): Promise<MarginResult>;
  // Durable-settlement surfacing (optional: providers with durable local
  // settlement state — Lighter). Read-only listings plus selective,
  // explicit acknowledgment; never destructive read-all.
  getPendingManualRecoveries?(): Promise<PerpsPendingManualRecovery[]>;
  reviewRecoveryVenue?(params?: {
    providerId?: PerpsProviderType;
  }): Promise<PerpsRecoveryVenueReview>;
  resolveRecoveryProtection?(
    params: ResolveRecoveryProtectionParams,
  ): Promise<PerpsRecoveryProtectionResult>;
  getRecoveredDispatches?(): Promise<PerpsRecoveredDispatch[]>;
  /** Read local native attached identities; never creates, reattaches or replays orders. */
  getAttachedOrderGroups?(): Promise<AttachedOrderGroup[]>;
  /** Explicit venue review with existing registered local read authority only. */
  reviewAttachedOrderGroups?(): Promise<AttachedOrderGroup[]>;
  /** Non-financial venue checks with local persistence; no signing, retry or acknowledgment. */
  reconcileRecoveredDispatches?(): Promise<PerpsRecoveredDispatch[]>;
  acknowledgeRecoveredDispatch?(recoveryId: string): Promise<void>;
  getPositions(params?: GetPositionsParams): Promise<Position[]>;
  getAccountState(params?: GetAccountStateParams): Promise<AccountState>;
  getUserDataSnapshot?(
    params: GetUserDataSnapshotParams,
  ): Promise<PerpsUserDataSnapshot>;
  getMarkets(params?: GetMarketsParams): Promise<MarketInfo[]>;
  getMarketDataWithPrices(): Promise<PerpsMarketData[]>;
  withdraw(params: WithdrawParams): Promise<WithdrawResult>; // API operation - stays in provider
  // Note: deposit() is handled by PerpsController routing (blockchain operation)
  validateDeposit(
    params: DepositParams,
  ): Promise<{ isValid: boolean; error?: string }>; // Protocol-specific deposit validation
  validateOrder(
    params: OrderParams,
  ): Promise<{ isValid: boolean; error?: string }>; // Protocol-specific order validation
  validateClosePosition(
    params: ClosePositionParams,
  ): Promise<{ isValid: boolean; error?: string }>; // Protocol-specific position close validation
  validateWithdrawal(
    params: WithdrawParams,
  ): Promise<{ isValid: boolean; error?: string }>; // Protocol-specific withdrawal validation

  // Historical data operations
  /**
   * Historical trade fills - actual executed trades with exact prices and fees.
   * Purpose: Track what actually happened when orders were executed.
   * Example: Market long 1 ETH @ $50,000 → OrderFill with exact execution price and fees
   */
  getOrderFills(
    params?: GetOrderFillsParams,
    options?: PerpsReadOptions,
  ): Promise<OrderFill[]>;

  /**
   * A market's most recent public trades (every user's), newest first.
   * Optional so providers without a public trade feed can omit it.
   */
  getPublicTrades?(params: GetPublicTradesParams): Promise<PublicTrade[]>;

  /**
   * Get fills using WebSocket cache first, falling back to REST API.
   * OPTIMIZATION: Uses cached fills when available (0 API weight), only calls REST on cache miss.
   * Purpose: Prevent 429 errors during rapid market switching by reusing cached fills.
   *
   * @param params - Optional filter parameters (startTime, symbol)
   */
  getOrFetchFills(params?: GetOrFetchFillsParams): Promise<OrderFill[]>;

  /**
   * Get historical portfolio data
   * Purpose: Retrieve account value from previous periods for PnL tracking
   * Example: Get account value from yesterday to calculate 24h percentage change
   *
   * @param params - Optional parameters for historical portfolio retrieval
   */
  getHistoricalPortfolio(
    params?: GetHistoricalPortfolioParams,
  ): Promise<HistoricalPortfolioResult>;

  /**
   * Historical order lifecycle - order placement, modifications, and status changes.
   * Purpose: Track the complete journey of orders from request to completion.
   * Example: Limit buy 1 ETH @ $48,000 → Order with status 'open' → 'filled' when executed
   */
  getOrders(
    params?: GetOrdersParams,
    options?: PerpsReadOptions,
  ): Promise<Order[]>;

  /**
   * Currently active open orders (real-time status).
   * Purpose: Show orders that are currently open/pending execution (not historical states).
   * Different from getOrders() which returns complete historical order lifecycle.
   * Example: Shows only orders that are actually open right now in the exchange.
   */
  getOpenOrders(params?: GetOrdersParams): Promise<Order[]>;

  /**
   * Historical funding payments - periodic costs/rewards for holding positions.
   * Purpose: Track ongoing expenses and income from position maintenance.
   * Example: Holding long ETH position → Funding payment of -$5.00 (you pay the funding)
   */
  getFunding(
    params?: GetFundingParams,
    options?: PerpsReadOptions,
  ): Promise<Funding[]>;

  /**
   * Get user non-funding ledger updates (deposits, transfers, withdrawals)
   */
  getUserNonFundingLedgerUpdates(params?: {
    /** Reject unavailable history with a venue error code. Aggregated reads throw
     * HistoryDiscoveryError with the successfully fetched rows. */
    throwOnUnavailable?: boolean;
    accountId?: string;
    startTime?: number;
    endTime?: number;
  }): Promise<RawLedgerUpdate[]>;

  /**
   * Resolve the provider's currently active account identifier.
   * Used by the REST coalesce layer so cached payloads are account-scoped
   * even when callers omit params.accountId (the common hook path) — prevents
   * one account's data from being served after an account switch within
   * the coalesce TTL window.
   */
  getCurrentAccountId(): Promise<CaipAccountId>;

  /**
   * Get user history (deposits, withdrawals, transfers)
   */
  getUserHistory(params?: {
    /** Reject unavailable history with a venue error code. Aggregated reads throw
     * HistoryDiscoveryError with the successfully fetched rows. */
    throwOnUnavailable?: boolean;
    accountId?: CaipAccountId;
    startTime?: number;
    endTime?: number;
  }): Promise<UserHistoryItem[]>;

  // Protocol-specific calculations
  calculateLiquidationPrice(params: LiquidationPriceParams): Promise<string>;
  calculateMaintenanceMargin(params: MaintenanceMarginParams): Promise<number>;
  getMaxLeverage(
    asset: string,
    providerId?: PerpsProviderType,
  ): Promise<number>;
  calculateFees(params: FeeCalculationParams): Promise<FeeCalculationResult>;
  /**
   * Read-only projection of the position that would remain after the proposed
   * order. Isolated-margin venues apply selected leverage to the whole
   * resulting position and use the maintenance tier at liquidation notional.
   * Hyperliquid projects Cross positions too; `reason: 'cross_margin'` is no
   * longer returned by it.
   */
  previewPositionModify(
    params: PositionModifyPreviewParams,
  ): Promise<PositionModifyPreviewResult>;
  /**
   * Liquidation price of the Cross position an order would leave, as a typed
   * result that never rejects. Optional: a provider without it is treated as
   * `{ status: 'unavailable', reason: 'provider' }`.
   */
  estimateCrossLiquidation?(
    params: EstimateCrossLiquidationParams,
  ): Promise<CrossLiquidationEstimate>;

  // Live data subscriptions → Direct UI (NO Redux, maximum speed)
  subscribeToPrices(params: SubscribePricesParams): () => void;
  subscribeToPositions(params: SubscribePositionsParams): () => void;
  subscribeToOrderFills(params: SubscribeOrderFillsParams): () => void;
  subscribeToOrders(params: SubscribeOrdersParams): () => void;
  subscribeToAccount(params: SubscribeAccountParams): () => void;
  subscribeToOICaps(params: SubscribeOICapsParams): () => void;
  subscribeToCandles(params: SubscribeCandlesParams): () => void;
  subscribeToOrderBook(params: SubscribeOrderBookParams): () => void;
  /**
   * Stream a market's public trades (every user's). Optional so providers
   * without a public trade feed can omit it.
   */
  subscribeToPublicTrades?(params: SubscribePublicTradesParams): () => void;
  /**
   * Stream one market's per-side available to trade as the venue reports it.
   * Optional: when a provider omits it, the controller reports `onError` to
   * subscribers. Never computed locally.
   */
  subscribeToAvailableToTrade?(
    params: SubscribeAvailableToTradeParams,
  ): () => void;

  // Live data configuration
  setLiveDataConfig(config: Partial<LiveDataConfig>): void;

  // Connection management
  toggleTestnet(): Promise<ToggleTestnetResult>;
  initialize(): Promise<InitializeResult>;
  isReadyToTrade(): Promise<ReadyToTradeResult>;
  /**
   * Run the provider's deferred trading setup (for example account migration,
   * builder fee, referral or venue-key registration) ahead of the first
   * order. The result is described on `PerpsController.prepareTradingWallet`.
   * Providers without such setup omit it.
   */
  prepareTradingWallet?(): Promise<ReadyToTradeResult>;
  /**
   * Forget every agent the provider resolved, so the next L1 action asks its
   * resolver again. Providers without agents omit it.
   */
  clearAgentSigners?(): void;
  disconnect(): Promise<DisconnectResult>;
  ping(timeoutMs?: number): Promise<void>; // Lightweight WebSocket health check with configurable timeout
  getWebSocketConnectionState?(): WebSocketConnectionState; // Optional: get current WebSocket connection state
  subscribeToConnectionState?(
    listener: (
      state: WebSocketConnectionState,
      reconnectionAttempt: number,
    ) => void,
  ): () => void; // Optional: subscribe to WebSocket connection state changes
  reconnect?(): Promise<void>; // Optional: manually trigger WebSocket reconnection
  /** Optional: this provider's own health. Others derive it from connection state. */
  getProviderHealth?(): PerpsProviderHealth;
  /** Optional: current health immediately, then every change. */
  subscribeToProviderHealth?(
    listener: (health: PerpsProviderHealth) => void,
  ): () => void;

  // Block explorer
  getBlockExplorerUrl(address?: string): string;

  // Fee discount context (optional - for MetaMask reward discounts)
  /**
   * Which provider a write with this route actually reaches.
   *
   * Implemented only by an aggregating provider, whose `protocolId` names the
   * aggregate rather than the route and whose reads span every active provider.
   * A single provider needs no answer: every write reaches itself.
   *
   * @param providerId - Explicit route, or undefined for the default.
   * @returns The provider id the write will be submitted through.
   */
  getWriteProviderId?(providerId?: PerpsProviderType): PerpsProviderType;

  /**
   * Registered execution venues for an aggregating provider. Unlike position
   * reads, this includes venues whose balances or positions are unavailable.
   *
   * @returns Registered venues available for selection.
   */
  getProviderIds?(): PerpsProviderType[];

  /**
   * Whether the execution venue consumes fee resolutions or discounts.
   * Direct providers may omit this; the presence of a fee setter is sufficient.
   *
   * @param providerId - Venue to check, or the default route when omitted.
   * @returns Whether resolving a fee for this venue has an effect.
   */
  supportsFeeResolution?(providerId?: PerpsProviderType): boolean;

  setUserFeeDiscount?(discountBips: number | undefined): void;
  /**
   * Set the full fee resolution context, including attribution source.
   *
   * @param resolution - Resolved fee, or undefined to clear it.
   * @param providerId - Venue the resolution is for. An aggregating provider
   * applies it to that venue only, so a fan-out write can price each venue on
   * its own; when omitted it applies to every venue. A single provider is its
   * only venue and may ignore it.
   */
  setUserFeeResolution?(
    resolution: PerpsFeeResolution | undefined,
    providerId?: PerpsProviderType,
  ): void;
  /**
   * Approve the dedicated subscription builder outside order submission.
   *
   * @deprecated ADR 0064 replaced the dedicated subscription builder with cloid
   * marking on the standard builder. Nothing on the order path reads this
   * approval any more; it is retained only so the previous design can be
   * restored cheaply if cloid marking does not hold up in shadow mode.
   */
  approveSubscriptionBuilderFee?(): Promise<boolean>;

  // HIP-3 (Builder-deployed DEXs) operations - optional for backward compatibility
  /**
   * Get list of available HIP-3 builder-deployed DEXs
   *
   * @param params - Optional parameters (reserved for future filters/pagination)
   * @returns Array of DEX names (empty string '' represents main DEX)
   */
  getAvailableDexs?(params?: GetAvailableDexsParams): Promise<string[]>;

  /**
   * Fetch historical OHLCV candle data for a symbol.
   * Optional: only providers that support historical candles need to implement this.
   */
  fetchHistoricalCandles?(options: {
    symbol: string;
    interval: CandlePeriod;
    limit?: number;
    endTime?: number;
    providerId?: PerpsProviderType;
  }): Promise<CandleData>;
};
