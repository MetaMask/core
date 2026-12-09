// Core Backend Package Exports

// ============================================================================
// BACKEND WEBSOCKET SERVICE
// ============================================================================

export {
  BackendWebSocketService,
  getCloseReason,
  SubscriptionRefusedError,
  WebSocketState,
  WebSocketEventType,
} from './ws/BackendWebSocketService.js';

export type {
  BackendWebSocketServiceOptions,
  ClientRequestMessage,
  ServerResponseMessage,
  ServerNotificationMessage,
  WebSocketMessage,
  ChannelCallback,
  WebSocketSubscription,
  UnsubscribeResult,
  SharedChannelSubscription,
  WebSocketConnectionInfo,
  BackendWebSocketServiceActions,
  BackendWebSocketServiceConnectionStateChangedEvent,
  BackendWebSocketServiceEvents,
  BackendWebSocketServiceMessenger,
} from './ws/BackendWebSocketService.js';

// ============================================================================
// ACCOUNT ACTIVITY SERVICE
// ============================================================================

export {
  AccountActivityService,
  ACCOUNT_ACTIVITY_SERVICE_ALLOWED_ACTIONS,
  ACCOUNT_ACTIVITY_SERVICE_ALLOWED_EVENTS,
} from './ws/AccountActivityService.js';

export type {
  SystemNotificationData,
  SubscriptionOptions,
  AccountActivityServiceOptions,
  AccountActivityServiceActions,
  AllowedActions as AccountActivityServiceAllowedActions,
  AccountActivityServiceTransactionUpdatedEvent,
  AccountActivityServiceBalanceUpdatedEvent,
  AccountActivityServiceSubscriptionErrorEvent,
  AccountActivityServiceStatusChangedEvent,
  AccountActivityServiceEvents,
  AllowedEvents as AccountActivityServiceAllowedEvents,
  AccountActivityServiceMessenger,
} from './ws/AccountActivityService.js';

// ============================================================================
// SHARED TYPES
// ============================================================================

export type {
  Transaction,
  Asset,
  Balance,
  Transfer,
  BalanceUpdate,
  AccountActivityMessage,
} from './types.js';

// ============================================================================
// API PLATFORM CLIENT SERVICE
// ============================================================================

export {
  ApiPlatformClientService,
  apiPlatformClientServiceName,
} from './ApiPlatformClientService.js';

export type {
  ApiPlatformClientServiceOptions,
  ApiPlatformClientServiceActions,
  ApiPlatformClientServiceEvents,
  ApiPlatformClientServiceMessenger,
} from './ApiPlatformClientService.js';

// ============================================================================
// OHLCV SERVICE
// ============================================================================

export {
  OHLCVService,
  OHLCV_SERVICE_ALLOWED_ACTIONS,
  OHLCV_SERVICE_ALLOWED_EVENTS,
} from './ws/ohlcv/index.js';

export type {
  OHLCVBar,
  OHLCVSubscriptionOptions,
  OHLCVSystemNotificationData,
  OHLCVServiceOptions,
  OHLCVServiceActions,
  OHLCVServiceAllowedActions,
  OHLCVServiceBarUpdatedEvent,
  OHLCVServiceChainStatusChangedEvent,
  OHLCVServiceSubscriptionErrorEvent,
  OHLCVServiceEvents,
  OHLCVServiceAllowedEvents,
  OHLCVServiceMessenger,
} from './ws/ohlcv/index.js';

// ============================================================================
// CHANNEL SUBSCRIPTION MANAGER
// ============================================================================

export { ChannelSubscriptionManager } from './ws/ChannelSubscriptionManager.js';

export type {
  ChannelSubscriptionManagerMessenger,
  ChannelSubscriptionManagerOptions,
  ChannelSubscriptionOperation,
} from './ws/ChannelSubscriptionManager.js';

// ============================================================================
// LAUNCHPAD TOKEN DETAILS SERVICE
// ============================================================================

export {
  LaunchpadTokenDetailsService,
  LAUNCHPAD_TDP_SERVICE_ALLOWED_ACTIONS,
  LAUNCHPAD_TDP_SERVICE_ALLOWED_EVENTS,
  buildChannel,
  normalizeEvent,
  parseBatch,
  LAUNCHPAD_SUBSCRIPTION_NAMESPACE,
} from './ws/launchpad/index.js';

export type {
  LaunchpadSystemNotificationData,
  LaunchpadTokenDetailsServiceOptions,
  LaunchpadTokenDetailsServiceActions,
  LaunchpadTokenDetailsServiceAllowedActions,
  LaunchpadTokenDetailsServiceTokenUpdatedEvent,
  LaunchpadTokenDetailsServiceStatusChangedEvent,
  LaunchpadTokenDetailsServiceSubscriptionErrorEvent,
  LaunchpadTokenDetailsServiceEvents,
  LaunchpadTokenDetailsServiceAllowedEvents,
  LaunchpadTokenDetailsServiceMessenger,
  LaunchpadEventType,
  RawLaunchpadTokenEvent,
  LaunchpadTokenCreatedEvent,
  LaunchpadTokenStatsEvent,
  LaunchpadTokenMigratedEvent,
  LaunchpadTokenEvent,
  LaunchpadTokenDetailsSubscriptionOptions,
} from './ws/launchpad/index.js';

// ============================================================================
// MARKET STATS SERVICE
// ============================================================================

export {
  MarketStatsService,
  MARKET_STATS_SERVICE_ALLOWED_ACTIONS,
  MARKET_STATS_SERVICE_ALLOWED_EVENTS,
  buildMarketStatsChannel,
  parseMarketStatsBatch,
  parseMarketStatsChannel,
  MARKET_STATS_BATCH_CHANNEL,
  MARKET_STATS_NAMESPACE,
  MARKET_STATS_SYSTEM_NOTIFICATIONS_CHANNEL,
  applyLiveTokenFiat,
  applyMarketStatsPrices,
  liveFiatDelta,
  liveGroupFiatAdjustments,
  liveHoldingFiat,
  marketStatsAssetKey,
  marketStatsQueryKey,
  quotesFor,
  readLiveQuotes,
  shareMarketStatsData,
  subscribeLiveQuotes,
} from './ws/market-stats/index.js';

export type {
  MarketStatsPriceUpdate,
  MarketStatsSubscriptionOptions,
  MarketStatsChainStatus,
  MarketStatsSystemNotificationData,
  MarketStatsServiceActions,
  MarketStatsServiceAllowedActions,
  MarketStatsServicePricesUpdatedEvent,
  MarketStatsServiceEvents,
  MarketStatsServiceAllowedEvents,
  MarketStatsServiceMessenger,
  LivePriceMap,
  LiveQuote,
  MarketStatsQuoteHandlers,
  MarketStatsQuotesQueryKey,
  SubscribeToMarketStats,
  UnsubscribeMarketStats,
} from './ws/market-stats/index.js';

// ============================================================================
// WEBSOCKET HEALTH SERVICE
// ============================================================================

export {
  WebSocketHealthService,
  DEFAULT_HEALTH_DEBOUNCE_MS,
  SYSTEM_NOTIFICATIONS_CHANNEL_PREFIX,
  WEB_SOCKET_HEALTH_SERVICE_ALLOWED_ACTIONS,
  WEB_SOCKET_HEALTH_SERVICE_ALLOWED_EVENTS,
} from './ws/health/index.js';

export type {
  ChainHealth,
  DeliveryMode,
  DeliveryPolicy,
  DeliveryRecommendation,
  ChainDeliveryRecommendation,
  DomainDelivery,
  DomainDeliveryChange,
  WebSocketHealthServiceOptions,
  WebSocketHealthServiceActions,
  WebSocketHealthServiceAllowedActions,
  WebSocketHealthServiceDeliveryChangedEvent,
  WebSocketHealthServiceEvents,
  WebSocketHealthServiceAllowedEvents,
  WebSocketHealthServiceMessenger,
  WebSocketHealthServiceRegisterDomainAction,
  WebSocketHealthServiceGetDeliveryAction,
  WebSocketHealthServiceGetDomainDeliveryAction,
} from './ws/health/index.js';

// ============================================================================
// API PLATFORM CLIENT
// ============================================================================

export {
  ApiPlatformClient,
  createApiPlatformClient,
  // Individual API clients
  AccountsApiClient,
  PricesApiClient,
  TokenApiClient,
  TokensApiClient,
  // Constants
  API_URLS,
  STALE_TIMES,
  GC_TIMES,
  V6_DEFI_POSITION_TYPES,
  // Helpers
  calculateRetryDelay,
  getQueryOptionsOverrides,
  shouldRetry,
  // Errors
  HttpError,
} from './api/index.js';

// ============================================================================
// API PLATFORM CLIENT TYPES
// ============================================================================

export type {
  // Client options
  ApiPlatformClientOptions,
  ApiUrls,
  FetchOptions,
  // Shared types
  PageInfo,
  SupportedCurrency,
  MarketDataDetails,
  // Accounts API types
  V5BalanceItem,
  V5BalancesResponse,
  V2BalanceItem,
  V2BalancesResponse,
  V4BalancesResponse,
  V6VsCurrency,
  V6DeFiPositionType,
  V6BalanceMetadata,
  V6StellarTokenBalanceMetadata,
  V6TokenBalanceMetadata,
  V6BalanceItem,
  V6BalancesResponse,
  V1SupportedNetworksResponse,
  V2SupportedNetworksResponse,
  V2ActiveNetworksResponse,
  V1TransactionByHashResponse,
  V1AccountTransactionsResponse,
  V4MultiAccountTransactionsResponse,
  V5Transaction,
  V5TransactionValueTransfer,
  V5TransactionMiscOperation,
  V5TransactionFeeAsset,
  V5TransactionFee,
  V5TransactionLog,
  V5TransactionRecord,
  V5TransactionByIdResponse,
  V5TransactionByIdQueryOptions,
  V5MultiAccountTransactionsResponse,
  V5MultiAccountTransactionsQueryOptions,
  ValueTransfer,
  V1AccountRelationshipResult,
  NftItem,
  V2NftsResponse,
  TokenDiscoveryItem,
  V2TokensResponse,
  // Prices API types
  V3SpotPricesResponse,
  CoinGeckoSpotPrice,
  ExchangeRateInfo,
  V1ExchangeRatesResponse,
  PriceSupportedNetworksResponse,
  PriceV1SupportedNetworksResponse,
  PriceV2SupportedNetworksResponse,
  V1HistoricalPricesResponse,
  V3HistoricalPricesResponse,
  // Token API types
  TokenMetadata,
  TokenListQueryOptions,
  TokenV2SupportedNetworksResponse,
  V1TokenDescriptionResponse,
  NetworkInfo,
  TopAsset,
  TrendingSortBy,
  TrendingToken,
  TopGainersSortOption,
  TrendingSortOption,
  V1SuggestedOccurrenceFloorsResponse,
  V2AssetResponse,
  V2AssetsQueryOptions,
  // Tokens API types
  V1TokenSupportedNetworksResponse,
  V2TokenSupportedNetworksResponse,
  V3AssetResponse,
} from './api/index.js';
