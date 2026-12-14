import type {
  CaipAccountId,
  CaipAssetId,
  CaipChainId,
  Hex,
} from '@metamask/utils';

import type { CandlePeriod } from '../constants/chartConfig.js';
import type { PerpsErrorDetails } from '../errors.js';
import type { PerpsErrorCode } from '../perpsErrorCodes.js';
import type { LighterProvider } from '../providers/LighterProvider.js';
import type { HyperLiquidMarginTier } from '../utils/hyperLiquidPositionPreview.js';
import type {
  PerpsAccess,
  PerpsActiveProviderMode,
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
import type { LighterSignerBridge } from './lighter-types.js';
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
import type { CandleData, OrderDirection, OrderType } from './perps-types.js';
import type {
  PerpsAgentAccount,
  PerpsAgentSigner,
  PerpsSelectedPaymentToken,
} from './platform.js';
import type {
  ClosePositionParams,
  ClosePositionsParams,
  ClosePositionsResult,
  MarginMode,
  MarginResult,
  Position,
  ReplacePositionTPSLLegParams,
  UpdateMarginParams,
  UpdatePositionTPSLParams,
} from './positions.js';
import type { PerpsProviderType } from './provider.js';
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

export type { PerpsProviderType } from './provider.js';

/** Provider-agnostic raw ledger update. Fields match the common shape across providers. */
export type RawLedgerUpdate = {
  providerId?: PerpsProviderType; // Venue that served this row (injected by aggregator)
  hash: string;
  time: number;
  delta: {
    type: string;
    usdc?: string;
    coin?: string;
  };
};

// User history item for deposits and withdrawals
export type UserHistoryItem = {
  providerId?: PerpsProviderType; // Venue that served this row (injected by aggregator)
  id: string;
  timestamp: number;
  type: 'deposit' | 'withdrawal';
  amount: string;
  asset: string;
  txHash: string;
  status: 'completed' | 'failed' | 'pending';
  details: {
    source: string;
    bridgeContract?: string;
    recipient?: string;
    blockNumber?: string;
    chainId?: string;
    synthetic?: boolean;
  };
};

// Parameters for getting user history
export type GetUserHistoryParams = {
  startTime?: number;
  endTime?: number;
  accountId?: CaipAccountId;
};

// Trade configuration saved per market per network
export type TradeConfiguration = {
  leverage?: number; // Last used leverage for this market
  marginMode?: MarginMode; // Last Isolated/Cross pick for this market
  // Pending trade configuration (temporary, expires after 30 seconds)
  pendingConfig?: {
    amount?: string; // Order size in USD
    leverage?: number; // Leverage
    takeProfitPrice?: string; // Take profit price
    stopLossPrice?: string; // Stop loss price
    limitPrice?: string; // Limit price (for limit orders)
    orderType?: OrderType; // Market vs limit
    reduceOnly?: boolean; // Whether the order may only reduce a position
    timestamp: number; // When the config was saved (for expiration check)
  };
};

// Market asset type classification (reusable across components)
export enum MarketCategory {
  CryptoCurrency = 'crypto',
  Stock = 'stock',
  PreIpo = 'pre-ipo',
  Index = 'index',
  Etf = 'etf',
  Commodity = 'commodity',
  Forex = 'forex',
  Memecoin = 'memecoin',
}

export type MarketType = `${MarketCategory}`;

/**
 * Metadata extracted from Terminal API for a single asset.
 * Used downstream to enrich PerpsMarketData with name, keywords, tags, etc.
 */
export type TerminalAssetMetadata = {
  name?: string;
  description?: string;
  keywords?: string[];
  tags?: string[];
  categories?: string[];
  marketType?: MarketType;
  /**
   * Epoch ms when this market was listed on the Terminal backend.
   * Normalized from the raw API value (number or ISO string).
   */
  listedAt?: number;
};

// Market type filter for UI category badges
export type MarketTypeFilter =
  | 'all'
  | 'crypto'
  | 'memecoin'
  | 'stock'
  | 'pre-ipo'
  | 'index'
  | 'etf'
  | 'commodity'
  | 'forex'
  | 'new';

/**
 * Ordered list of data-model market categories for UI pills.
 * Does not include the 'all' or 'new' sentinel values — those are applied
 * via dedicated UI controls, not the category pills.
 *
 * Note: 'memecoin' is a derived category (marketType === 'crypto' &&
 * tags.includes('memecoin')). It overlaps with 'crypto' by design —
 * memecoins appear under both pills.
 *
 * Kept in sync with {@link MarketTypeFilter} via `satisfies`.
 */
export const MARKET_CATEGORIES = [
  'crypto',
  'memecoin',
  'stock',
  'pre-ipo',
  'index',
  'etf',
  'commodity',
  'forex',
] as const satisfies MarketTypeFilter[];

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

export type MarketInfo = {
  name: string; // HyperLiquid: universe name (asset symbol)
  szDecimals: number; // HyperLiquid: size decimals
  /** Fixed decimal price grid, when the venue declares one. */
  priceDecimals?: number;
  maxLeverage: number; // HyperLiquid: max leverage
  marginTableId: number; // HyperLiquid: margin requirements table ID
  marginMode?: 'strictIsolated' | 'noCross'; // HyperLiquid market capability
  onlyIsolated?: true; // HyperLiquid: isolated margin only (optional, only when true)
  isDelisted?: true; // HyperLiquid: delisted status (optional, only when true)
  /**
   * HyperLiquid margin tiers for `marginTableId`, lowest notional first, as
   * `resolveHyperLiquidMarginTiers` resolves them from the venue's `meta`.
   * Omitted when the table cannot be resolved, and on lists served from the
   * Terminal market snapshot; `getOrderCapabilities` always reads them from
   * the venue.
   */
  marginTiers?: HyperLiquidMarginTier[];
  minimumOrderSize?: number; // Minimum order size in USD (protocol-specific)
  providerId?: PerpsProviderType; // Multi-provider: which provider this market comes from (injected by aggregator)
  /** Cross-venue identity from the Terminal snapshot. */
  marketKey?: string;
  /** Venue price divided by canonical market price. */
  priceScale?: number;
};

/**
 * Market data with prices for UI display
 * Protocol-agnostic interface for market information with formatted values
 */
export type PerpsMarketData = {
  /**
   * Stable backend market identifier supplied by the Terminal global snapshot
   * (e.g. 'btc-hyperliquid-mainnet'). Used as the key for perp-alerts API
   * calls. Only present when data originates from that endpoint; omit checks
   * against this field must guard with `?? undefined`.
   */
  id?: string;
  /**
   * Token symbol (e.g., 'BTC', 'ETH')
   */
  symbol: string;
  /**
   * Full token name (e.g., 'Bitcoin', 'Ethereum')
   */
  name: string;
  /**
   * Human-readable asset description from Terminal API metadata, when available
   * (e.g., 'The leading smart contract platform. Home to DeFi, NFTs...').
   * Only populated when using the Terminal API backend and the asset has one.
   */
  description?: string;
  /**
   * Maximum leverage available as formatted string (e.g., '40x', '25x')
   */
  maxLeverage: string;
  /**
   * Current price as formatted string (e.g., '$50,000.00')
   */
  price: string;
  /**
   * 24h price change as formatted string (e.g., '+$1,250.00', '-$850.50')
   */
  change24h: string;
  /**
   * 24h price change percentage as formatted string (e.g., '+2.5%', '-1.8%')
   */
  change24hPercent: string;
  /**
   * 5-minute mark-price change from the v4 Terminal snapshot, formatted like
   * `change24h`. `--` means the window is unavailable. Clients should hide
   * that period and suppress its alerts.
   */
  change5m?: string;
  /**
   * 5-minute percent change from the v4 Terminal snapshot. `--%` means the
   * window is unavailable.
   */
  changePercent5m?: string;
  /**
   * 1-hour mark-price change from the v4 Terminal snapshot, formatted like
   * `change24h`. `--` means the window is unavailable. Clients should hide
   * that period and suppress its alerts.
   */
  change1h?: string;
  /**
   * 1-hour percent change from the v4 Terminal snapshot. `--%` means the
   * window is unavailable.
   */
  changePercent1h?: string;
  /**
   * Trading volume as formatted string (e.g., '$1.2B', '$850M')
   */
  volume: string;
  /**
   * Open interest as formatted string (e.g., '$24.5M', '$1.2B')
   */
  openInterest?: string;
  /**
   * Next funding time in milliseconds since epoch (optional, market-specific)
   */
  nextFundingTime?: number;
  /**
   * Funding interval in hours (optional, market-specific)
   */
  fundingIntervalHours?: number;
  /**
   * Current funding rate as decimal (optional, from predictedFundings API)
   */
  fundingRate?: number;
  /**
   * Venue within the provider that lists this market. Null or undefined is
   * the provider's main venue. For HyperLiquid it is the HIP-3 DEX ("xyz").
   */
  marketSource?: string | null;
  /**
   * Market asset type classification (optional)
   * - crypto: Cryptocurrency (default for most markets)
   * - stock: Individual stocks (HIP-3)
   * - pre-ipo: Pre-IPO assets (HIP-3)
   * - index: Market indices (HIP-3)
   * - etf: Exchange-traded funds (HIP-3)
   * - commodity: Commodity markets (HIP-3)
   * - forex: Foreign exchange pairs (HIP-3)
   */
  marketType?: MarketType;
  /**
   * Whether this is a HIP-3 market (has DEX prefix like xyz:, flx:)
   * Used to distinguish between crypto (isHip3=false) and non-crypto markets
   */
  isHip3?: boolean;
  /**
   * Whether this is a new/uncategorized market (HIP-3 markets not yet in explicit mapping)
   * Used for the "New" filter tab
   */
  isNewMarket?: boolean;
  /**
   * Multi-provider: which provider this market data comes from (injected by aggregator)
   */
  providerId?: PerpsProviderType;
  /**
   * Indicates this market snapshot came from the last known good cache after live fetch failure.
   */
  isStale?: boolean;
  /** Identifies an atomic Terminal summary whose price/change use mark semantics. */
  dataSource?: 'terminal-global-snapshot-mark';
  /** Source-bounded expiry for an atomic Terminal summary. */
  sourceExpiresAt?: number;
  /**
   * Searchable keywords from Terminal API metadata (e.g., ['defi', 'layer-1'])
   */
  keywords?: string[];
  /**
   * Taxonomy tags from Terminal API metadata (e.g., ['top-100', 'gaming'])
   */
  tags?: string[];
  /**
   * Market categories from Terminal API metadata (e.g., ['crypto', 'meme'])
   */
  categories?: string[];
  /** Timestamped hourly price points supplied by the atomic Terminal snapshot. */
  trend?: [timestampMs: number, price: string][];
  /**
   * Epoch ms when this market was listed on the Terminal backend.
   * Sourced from the Terminal API `listedAt` field.
   * Clients can use this to surface recently added markets (e.g. markets listed within the last 30 days).
   */
  listedAt?: number;
  /** Asset icon URL from the Terminal global snapshot. */
  iconUrl?: string;
  /**
   * Cross-venue market identity from the Terminal global snapshot. Rows from
   * different providers with the same `marketKey` are the same market.
   */
  marketKey?: string;
  /** Venue price divided by canonical market price. */
  priceScale?: number;
  /**
   * Unformatted numbers behind the display strings, which `sortMarkets` sorts
   * on. A value is absent when the venue did not report it.
   */
  numericValues?: PerpsMarketNumericValues;
};

/**
 * Unformatted values of a {@link PerpsMarketData} row: `price` and USD
 * `volume` and `openInterest`, and `change24hPercent` in percent (`2.5` for
 * 2.5%).
 */
export type PerpsMarketNumericValues = {
  price?: number;
  change24hPercent?: number;
  volume?: number;
  openInterest?: number;
};

/** One display row with its original venue rows, preferred venue first. */
export type GroupedPerpsMarket = PerpsMarketData & {
  /** Stable display identity, distinct for a backend group and a venue row. */
  rowId: string;
  venues: PerpsMarketData[];
};

export type ToggleTestnetResult = {
  success: boolean;
  isTestnet: boolean;
  error?: string;
  /** Stable classification when the network toggle fails. */
  errorCode?: PerpsErrorCode;
  /** Provider-tagged details. Raw venue text is excluded. */
  errorDetails?: PerpsErrorDetails;
};

export type AssetRoute = {
  assetId: CaipAssetId; // CAIP asset ID (e.g., "eip155:42161/erc20:0xaf88.../default")
  chainId: CaipChainId; // CAIP-2 chain ID where the bridge contract is located
  contractAddress: Hex; // Bridge contract address for deposits/withdrawals
  /**
   * Venue this route moves funds to/from. In aggregated mode, routes from
   * every active venue are listed; identical asset/chain routes belonging
   * to different venues are distinct entries.
   */
  providerId?: PerpsProviderType;
  constraints?: {
    minAmount?: string; // Minimum deposit/withdrawal amount
    maxAmount?: string; // Maximum deposit/withdrawal amount
    estimatedTime?: string; // Estimated processing time (formatted string - deprecated, use estimatedMinutes)
    estimatedMinutes?: number; // Estimated processing time in minutes (raw value for UI formatting)
    fees?: {
      fixed?: number; // Fixed fee amount (e.g., 1 for 1 token)
      percentage?: number; // Percentage fee (e.g., 0.05 for 0.05%)
      token?: string; // Fee token symbol (e.g., 'USDC', 'ETH')
    };
  };
};

export type SwitchProviderResult = {
  success: boolean;
  providerId: PerpsActiveProviderMode;
  error?: string;
};

/**
 * Result of setting the default provider used by aggregated-mode routing.
 *
 * `setDefaultProvider` never re-initializes the controller or reconnects
 * any stream, so there is no asynchronous work to await.
 */
export type SetDefaultProviderResult = {
  success: boolean;
  defaultProvider: PerpsProviderType;
  error?: string;
};

/**
 * Temporary trade configuration captured while a placement flow is
 * interrupted. Expires after `PERPS_CONSTANTS.PendingTradeConfigurationTtlMs`.
 */
export type PerpsPendingTradeConfiguration = {
  amount?: string; // Order size in USD
  leverage?: number; // Leverage
  takeProfitPrice?: string; // Take profit price
  stopLossPrice?: string; // Stop loss price
  limitPrice?: string; // Limit price (for limit orders)
  orderType?: OrderType; // Market vs limit
  reduceOnly?: boolean; // Whether the order may only reduce a position
  direction?: OrderDirection; // Long vs short
  /** When user used pay-with-token in PerpsPayRow: minimal token shape to restore selection */
  selectedPaymentToken?: PerpsSelectedPaymentToken | null;
  timestamp: number; // When the config was saved (for expiration check)
};

/**
 * Persisted per-market trade configuration: leverage, order-book grouping,
 * margin mode and the expiring pending config.
 */
export type PerpsTradeConfiguration = {
  leverage?: number; // Last used leverage for this market
  orderBookGrouping?: number; // Persisted price grouping for order book
  marginMode?: MarginMode; // Last Isolated/Cross pick for this market
  pendingConfig?: PerpsPendingTradeConfiguration;
};

/**
 * Trade configurations keyed by provider id and then market symbol, so a
 * value saved for one venue (for example HyperLiquid BTC) never applies to
 * the same symbol on another venue.
 */
export type PerpsProviderTradeConfigurations = {
  [providerId: string]: { [marketSymbol: string]: PerpsTradeConfiguration };
};

export type DepositParams = {
  amount: string; // Amount to deposit
  assetId: CaipAssetId; // Asset to deposit (required for validation)
  fromChainId?: CaipChainId; // Source chain (defaults to current network)
  toChainId?: CaipChainId; // Destination chain (defaults to HyperLiquid Arbitrum)
  recipient?: Hex; // Recipient address (defaults to selected account)
};

/** Params for depositWithConfirmation: prepares transaction for confirmation screen */
export type DepositWithConfirmationParams = {
  /** Optional deposit amount (display/tracking; actual amount comes from prepared transaction) */
  amount?: string;
  /** If true, uses addTransaction instead of submit to avoid navigation (e.g. deposit + place order flow) */
  placeOrder?: boolean;
  /**
   * Venue the deposit should settle on. In aggregated mode, omitting it uses
   * the routing default's route. A venue with no deposit route fails closed
   * instead of funding a different exchange.
   */
  providerId?: PerpsProviderType;
};

export type DepositResult = {
  success: boolean;
  txHash?: string;
  error?: string;
};

// Enhanced deposit flow state types for multi-step deposits
export type DepositStatus =
  | 'idle' // No deposit in progress
  | 'preparing' // Analyzing route & preparing transactions
  | 'swapping' // Converting token (e.g., ETH → USDC)
  | 'bridging' // Cross-chain transfer
  | 'depositing' // Final deposit to HyperLiquid
  | 'success' // Deposit completed successfully
  | 'error'; // Deposit failed at any step

export type DepositFlowType =
  | 'direct' // Same chain, same token (USDC on Arbitrum)
  | 'swap' // Same chain, different token (ETH → USDC)
  | 'bridge' // Different chain, same token (USDC on Ethereum → Arbitrum)
  | 'swap_bridge'; // Different chain, different token (ETH on Ethereum → USDC on Arbitrum)

export type DepositStepInfo = {
  totalSteps: number; // Total number of steps in this flow
  currentStep: number; // Current step (0-based index)
  stepNames: string[]; // Human-readable step names
  stepTxHashes?: string[]; // Transaction hashes for each completed step
};

export type WithdrawParams = {
  amount: string; // Amount to withdraw
  destination?: Hex; // Destination address (optional, defaults to current account)
  assetId?: CaipAssetId; // Asset to withdraw (defaults to USDC)
  providerId?: PerpsProviderType; // Multi-provider: optional provider override for routing
  environmentType?: string; // UI surface. Omitted from events when unset.
};

export type WithdrawResult = {
  success: boolean;
  txHash?: string;
  error?: string;
  /** Stable classification for a failed withdrawal. */
  errorCode?: PerpsErrorCode;
  /** Provider-tagged details. Raw venue text is excluded. */
  errorDetails?: PerpsErrorDetails;
  withdrawalId?: string; // Unique ID for tracking
  estimatedArrivalTime?: number; // Provider-specific arrival time
};

export type TransferBetweenDexsParams = {
  sourceDex: string; // Source DEX name ('' = main DEX, 'xyz' = HIP-3 DEX)
  destinationDex: string; // Destination DEX name ('' = main DEX, 'xyz' = HIP-3 DEX)
  amount: string; // USDC amount to transfer
};

export type TransferBetweenDexsResult = {
  success: boolean;
  txHash?: string;
  error?: string;
  /** Stable classification for a failed transfer. */
  errorCode?: PerpsErrorCode;
  /** Provider-tagged details. Raw venue text is excluded. */
  errorDetails?: PerpsErrorDetails;
};

export type GetHistoricalPortfolioParams = {
  accountId?: CaipAccountId; // Optional: defaults to selected account
};

export type HistoricalPortfolioResult = {
  accountValue1dAgo: string;
  timestamp: number;
};

export type LiveDataConfig = {
  priceThrottleMs?: number; // ms between price updates (default: 2000)
  positionThrottleMs?: number; // ms between position updates (default: 5000)
  maxUpdatesPerSecond?: number; // hard limit to prevent UI blocking
};

export type PerpsControllerConfig = {
  /**
   * Fallback blocked regions to use when RemoteFeatureFlagController fails to fetch.
   * The fallback is set by default if defined and replaced with remote block list once available.
   */
  fallbackBlockedRegions?: string[];
  /**
   * Fallback HIP-3 equity perps master switch to use when RemoteFeatureFlagController fails to fetch.
   * Controls whether HIP-3 (builder-deployed) DEXs are enabled.
   * The fallback is set by default if defined and replaced with remote feature flag once available.
   */
  fallbackHip3Enabled?: boolean;
  /**
   * Fallback HIP-3 market allowlist to use when RemoteFeatureFlagController fails to fetch.
   * Empty array = enable all markets (discovery mode), non-empty = allowlist specific markets.
   * Supports wildcards: "xyz:*" (all xyz markets), "xyz" (shorthand for "xyz:*"), "BTC" (main DEX market).
   * Only applies when HIP-3 is enabled.
   * The fallback is set by default if defined and replaced with remote feature flag once available.
   */
  fallbackHip3AllowlistMarkets?: string[];
  /**
   * Fallback HIP-3 market blocklist to use when RemoteFeatureFlagController fails to fetch.
   * Empty array = no blocking, non-empty = block specific markets.
   * Supports wildcards: "xyz:*" (block all xyz markets), "xyz" (shorthand for "xyz:*"), "BTC" (block main DEX market).
   * Always applied regardless of HIP-3 enabled state.
   * The fallback is set by default if defined and replaced with remote feature flag once available.
   */
  fallbackHip3BlocklistMarkets?: string[];

  /**
   * Override for the maximum allowed deviation of a market's price from its oracle
   * (reference) price before it is reported as untradable (`PriceUpdate.isTradable`),
   * as a decimal fraction (e.g. `0.95` = 95%). Protocol-agnostic: each provider applies
   * its own default when omitted (HyperLiquid uses
   * `HYPERLIQUID_CONFIG.OraclePriceDeviationLimit`, `0.95`). Lets a client tune the
   * threshold without a package release.
   */
  fallbackPriceDeviationLimit?: number;

  /**
   * Per-provider credentials and configuration.
   * Nested by provider name so each provider's settings are self-contained
   * and new protocols can be added without polluting the top-level config.
   * Passed from the init file where `process.env.X` is babel-transformed at build time.
   */
  providerCredentials?: PerpsProviderCredentials;
};

export type HyperLiquidCredentials = {
  /** Builder fee wallet address for testnet. Empty/omitted = uses BUILDER_FEE_CONFIG default. */
  builderAddressTestnet?: string;
  /** Builder fee wallet address for mainnet. Empty/omitted = uses BUILDER_FEE_CONFIG default. */
  builderAddressMainnet?: string;
  /** Dedicated subscription waiver builder for testnet. */
  subscriptionBuilderAddressTestnet?: string;
  /** Dedicated subscription waiver builder for mainnet. */
  subscriptionBuilderAddressMainnet?: string;
  /**
   * Resolves the agent approved for a main account on a network, or null to
   * sign with the main account (for example while the wallet is locked). Asked
   * when an L1 action (order, cancel, leverage, ...) is signed, unless the
   * account and network are bound through `PerpsController:setAgentSigner`.
   * An agent is kept until `setAgentSigner`, `clearAgentSigners` or a venue
   * rejection; null and failures are asked again at the next L1 action.
   * User-signed actions (builder fee, withdraw, ...) stay on the main account.
   * An agent whose signing throws stays in use: call
   * `PerpsController:clearAgentSigners` when its key locks.
   */
  getAgentSigner?: (
    account: PerpsAgentAccount,
  ) => Promise<PerpsAgentSigner | null>;
  /**
   * Called when the venue rejects an agent (revoked or expired, for example
   * after the user approved another agent under its name). The venue either
   * names the agent as an unknown wallet or answers the request it signed
   * with "Must deposit before performing actions"; the latter counts only
   * when `extraAgents` no longer lists the agent, or lists it past its
   * `validUntil` by this device's clock. That list holds named agents, so
   * approve the agent with a name. The provider
   * has dropped it, with a `setAgentSigner` binding to it, and the next L1
   * action asks `getAgentSigner` again, so re-check the approval before
   * answering. The rejected action failed with `KEYRING_LOCKED`. It gets the
   * agent's `address` as the `PerpsAgentSigner` supplied it. It is called
   * once per rejected write, so writes already in flight with the same agent
   * call it again: prompt the user at most once per agent.
   */
  onAgentRejected?: (account: PerpsAgentAccount, agentAddress: Hex) => void;
};

export type LighterCredentials = {
  /** Explicit bounded Chase probe on the actual testnet provider; ignored on mainnet. */
  chaseTestnetProbe?: boolean;
  /**
   * How long the Lighter socket stays open after its last listener leaves,
   * in milliseconds (defaults to `LIGHTER_SOCKET_IDLE_CLOSE_MS`, 30 s).
   */
  socketIdleCloseMs?: number;
  /** Whether Lighter provider is enabled via local env var. */
  enabled?: boolean;
  /** Lighter account index override (testnet tooling). */
  accountIndexTestnet?: number;
  accountIndexMainnet?: number;
  /**
   * MetaMask's Lighter fee collector account index — the integrator the
   * MetaMask fee accrues to — per network. Fees apply only when the
   * client configured the index for the network it runs on; the index is
   * never defaulted, so a collector account charging itself is impossible
   * unless a client explicitly passes its own.
   */
  integratorAccountIndexTestnet?: number;
  integratorAccountIndexMainnet?: number;
  /**
   * Preferred trading-key slot (defaults to LIGHTER_DEFAULT_API_KEY_INDEX).
   * Discovery-capable bridges may select another matching or unused slot.
   */
  apiKeyIndex?: number;
  /**
   * Client-owned Lighter signer. The client creates and persists the venue
   * key behind this bridge; Core receives only signing results and public
   * registration data, matching the injected-wallet boundary used by
   * HyperLiquid.
   *
   * Mobile uses an off-screen WebView bridge; headless clients may use an
   * in-process WASM bridge.
   * Optional — without it the Lighter provider is read-only. Lives on the
   * Lighter credentials bag, not PerpsPlatformDependencies, so the shared
   * platform surface stays venue-agnostic.
   */
  signerBridge?: LighterSignerBridge;
  /**
   * Loads the Lighter provider module. Clients whose bundler cannot load the
   * controller's own bundler-ignored import (for example Next.js) pass
   * `() => import('@metamask/perps-controller/providers/lighter')`, so only
   * clients that import that path bundle Lighter. Without it the controller
   * imports the module itself.
   */
  loadProvider?: () => Promise<{ LighterProvider: typeof LighterProvider }>;
};

export type PerpsProviderCredentials = {
  hyperliquid?: HyperLiquidCredentials;
  lighter?: LighterCredentials;
};

// Parameter interfaces - all fully optional for better UX
export type CheckEligibilityParams = {
  blockedRegions: string[]; // List of blocked region codes (e.g., ['US', 'CN'])
  geoLocation: string; // User's geolocation from GeolocationController
};

export type GetPositionsParams = {
  /**
   * Skip protection lookup for reads that only need position data.
   *
   * @internal
   */
  includeProtection?: boolean;
  /** Reject unavailable discovery instead of returning an empty position list. */
  throwOnUnavailable?: boolean;
  accountId?: CaipAccountId; // Optional: defaults to selected account
  includeHistory?: boolean; // Optional: include historical positions
  skipCache?: boolean; // Optional: bypass WebSocket cache and force API call (default: false)
  standalone?: boolean; // Optional: lightweight mode - skip full initialization, use standalone HTTP client (no wallet/WebSocket needed)
  userAddress?: string; // Optional: required when standalone is true - user address to query positions for
};

export type GetUserDataSnapshotParams = {
  userAddress: string;
  identity: {
    provider: 'hyperliquid';
    network: 'mainnet' | 'testnet';
    hip3ConfigVersion: number;
    dexes: string[];
  };
};

export type PerpsUserDataSnapshot = {
  positions: Position[];
  orders: Order[];
  accountState: AccountState;
  identity: GetUserDataSnapshotParams['identity'] & { address: string };
};

export type GetOrderFillsParams = {
  /** Reject unavailable history with a venue error code. Aggregated reads throw
   * HistoryDiscoveryError with the successfully fetched rows. */
  throwOnUnavailable?: boolean;
  accountId?: CaipAccountId; // Optional: defaults to selected account
  user?: Hex; // Optional: user address (defaults to selected account)
  startTime?: number; // Optional: start timestamp (Unix milliseconds)
  endTime?: number; // Optional: end timestamp (Unix milliseconds)
  limit?: number; // Optional: max number of results for pagination
  /** Hyperliquid grouping hint. Lighter always marks its per-execution rows as unaggregated. */
  aggregateByTime?: boolean;
};

/**
 * Parameters for getOrFetchFills - optimized cache-first fill retrieval.
 * Subset of GetOrderFillsParams for cache filtering.
 */
export type GetOrFetchFillsParams = {
  /** Reject unavailable history with a venue error code. Aggregated reads throw
   * HistoryDiscoveryError with the successfully fetched rows. */
  throwOnUnavailable?: boolean;
  startTime?: number; // Optional: start timestamp (Unix milliseconds)
  symbol?: string; // Optional: filter by symbol
};

export type GetOrdersParams = {
  /** Reject unavailable open-order discovery instead of returning an empty list.
   * Strict reads throw OrderDiscoveryError carrying any successfully fetched orders. */
  throwOnUnavailable?: boolean;
  accountId?: CaipAccountId; // Optional: defaults to selected account
  startTime?: number; // Optional: start timestamp (Unix milliseconds)
  endTime?: number; // Optional: end timestamp (Unix milliseconds)
  limit?: number; // Optional: max number of results for pagination
  offset?: number; // Optional: offset for pagination
  skipCache?: boolean; // Optional: bypass WebSocket cache and force API call (default: false)
  standalone?: boolean; // Optional: lightweight mode - skip full initialization, use standalone HTTP client (no wallet/WebSocket needed)
  userAddress?: string; // Optional: required when standalone is true - user address to query orders for
};

/**
 * Options for cache-aware provider read calls (getOrders, getOrderFills, etc.).
 * Provider-agnostic: providers without inner caches can ignore; providers that
 * cache at the service layer (e.g. HyperLiquid) must honor forceRefresh.
 */
export type PerpsReadOptions = {
  /** Bypass any provider-internal cache. Used for user-initiated refresh (pull-to-refresh). */
  forceRefresh?: boolean;
};

export type GetFundingParams = {
  /** Reject unavailable history with a venue error code. Aggregated reads throw
   * HistoryDiscoveryError with the successfully fetched rows. */
  throwOnUnavailable?: boolean;
  accountId?: CaipAccountId; // Optional: defaults to selected account
  startTime?: number; // Optional: start timestamp (Unix milliseconds)
  endTime?: number; // Optional: end timestamp (Unix milliseconds)
  /** On Lighter, maximum number of newest matching payments across pages;
   * a non-positive limit requests no rows. */
  limit?: number;
  offset?: number; // Optional: offset for pagination (not supported on Lighter)
};

export type GetSupportedPathsParams = {
  isTestnet?: boolean; // Optional: override current testnet state
  assetId?: CaipAssetId; // Optional: filter by specific asset
  symbol?: string; // Optional: filter by asset symbol (e.g., 'USDC')
  chainId?: CaipChainId; // Optional: filter by chain (CAIP-2 format)
};

/** Placeholder for future filter/pagination params (e.g., validated, chain). Empty today so the API signature is stable. */
export type GetAvailableDexsParams = Record<string, never>;

/** Field to sort markets by. */
export type SortField =
  | 'volume'
  | 'priceChange'
  | 'fundingRate'
  | 'openInterest';

/**
 * Field `sortMarkets` sorts on: a {@link SortField}, the current price, or the
 * market name.
 */
export type MarketSortField = SortField | 'price' | 'name';

/** Direction for market sorting. */
export type SortDirection = 'asc' | 'desc';

export type GetMarketsParams = {
  symbols?: string[]; // Optional symbol filter (e.g., ['BTC', 'xyz:XYZ100'])
  dex?: string; // HyperLiquid HIP-3: DEX name (empty string '' or undefined for main DEX). Other protocols: ignored.
  skipFilters?: boolean; // Skip market filtering (both allowlist and blocklist, default: false). When true, returns all markets without filtering.
  standalone?: boolean; // Lightweight mode: skip full initialization, only fetch market metadata (no wallet/WebSocket needed). Only main DEX markets returned. Use for discovery use cases like checking if a perps market exists.
  useTerminalApi?: boolean; // When true, enrich provider data from the legacy Terminal market endpoint.
  requireComplete?: boolean; // Reject when part of the venue's list could not be read, instead of leaving it out. Providers that read the list in one request ignore it.
  skipCache?: boolean; // Read the venue's market metadata afresh and refresh the provider's session cache with it. Providers without a metadata cache ignore it.
};

/**
 * Parameters for {@link PerpsController.getMarketDataWithPrices}.
 * Extends the base market-fetch params with optional category filtering,
 * sorting, and pagination that are applied as post-processing.
 */
export type GetMarketDataWithPricesParams = {
  standalone?: boolean; // Lightweight mode: see GetMarketsParams.standalone
  categories?: MarketTypeFilter[]; // Filter to markets matching any of these categories; omit for all markets
  excludeSymbols?: string[]; // Symbols to exclude from results (e.g. the currently viewed market)
  sortBy?: MarketSortField; // Sort results by this field (see sortMarkets)
  direction?: SortDirection; // Sort direction (default: desc)
  limit?: number; // Maximum number of results to return
  useTerminalApi?: boolean; // When true, enrich provider data from the legacy Terminal market endpoint.
};

export type GetPublicTradesParams = {
  /** Market symbol (e.g. 'BTC'), as for the other market-data reads. */
  symbol: string;
  /**
   * Maximum number of trades, newest first (default 50). Must be a positive
   * integer. Venues cap the count: Hyperliquid returns its last 10 trades
   * and Lighter at most 100.
   */
  limit?: number;
  /** Explicit provider route; defaults to the active/default provider. */
  providerId?: PerpsProviderType;
};

/** Market (or every market, when `symbol` is omitted) whose metadata is requested. */
export type GetMarketMetaParams = {
  /** Provider-specific market identifier, including any routing prefix. */
  symbol?: string;
  providerId?: PerpsProviderType;
};

/** Venue metadata for one market, from the provider's session cache. */
export type PerpsMarketMeta = {
  /** Market identifier, including any routing prefix. */
  symbol: string;
  /** Hyperliquid margin tiers, ascending; null when the venue has none. */
  marginTiers: HyperLiquidMarginTier[] | null;
  isDelisted: boolean;
  maxLeverage: number;
  /** Whether the market rejects Cross margin. */
  onlyIsolated: boolean;
};

export type FeeCalculationParams = {
  // Trigger placements are charged as their execution kind (a stop_limit pays
  // limit-order fees when it fills, a stop_market pays taker fees).
  orderType: OrderType;
  isMaker?: boolean;
  amount?: string;
  symbol: string; // Required: Asset identifier for HIP-3 fee calculation (e.g., 'BTC', 'xyz:TSLA')
  // Optional provider override. Omission uses active/default routing.
  providerId?: PerpsProviderType;
  // Read the account's venue rates again instead of a cached copy.
  skipCache?: boolean;
};

export type FeeCalculationResult = {
  // Total fees (protocol + MetaMask)
  feeRate?: number; // Total fee rate as decimal (e.g., 0.00145 for 0.145%), undefined when unavailable
  feeAmount?: number; // Total fee amount in USD (when amount is provided)
  // Protocol-specific base fees
  protocolFeeRate?: number; // Protocol fee rate (e.g., 0.00045 for HyperLiquid taker), undefined when unavailable
  protocolFeeAmount?: number; // Protocol fee amount in USD

  // MetaMask builder/revenue fee
  metamaskFeeRate?: number; // MetaMask fee rate (e.g., 0.001 for 0.1%), undefined when unavailable. Already discounted: do not apply `metamaskFeeDiscountBips` to it again
  metamaskFeeAmount?: number; // MetaMask fee amount in USD

  /**
   * Whether this placement can carry a MetaMask builder fee at all.
   *
   * A `metamaskFeeRate` of zero is ambiguous on its own: it is what a venue or
   * order type that has no builder field reports (`false` here), and also what
   * a fully waived discount leaves behind (`true` here). Only the provider
   * knows which, so it says so rather than leaving callers to guess from the
   * number. Absent when the provider does not report a policy.
   */
  chargesMetamaskBuilderFee?: boolean;

  /**
   * Fee source whose rate the MetaMask fee above was priced from: the winner
   * of the unified fee resolution this quote was computed with.
   *
   * Absent when the quote was not re-priced from a resolution, e.g. a
   * placement that carries no MetaMask builder fee. `subscription` always
   * implies a reduced fee. `rewards` can win a tie with the default, so it may
   * carry a 0% discount; check `metamaskFeeRate` before presenting it as a
   * reduction.
   *
   * Describes this preview only. The submit path resolves the fee again, so
   * the order is attributed to whichever source wins at submission.
   */
  feeSource?: PerpsFeeSource;

  /**
   * Discount the `feeSource` winner applied, in basis points off the default
   * MetaMask builder fee (e.g. 6500 for 65% off). `0` when no reduction
   * applied: when `default` won, or when `rewards` won with a 0% discount. A
   * `feeSource` other than `default` therefore does not imply a discount; check
   * this value instead.
   *
   * Already applied: `metamaskFeeRate` is `undiscountedMetamaskFeeRate`
   * reduced by this discount and floored to the tenth of a basis point the
   * venue charges. Do not discount `metamaskFeeRate` again. The floor can make
   * the actual reduction slightly larger than this figure, so derive savings
   * amounts from the two rates.
   *
   * Absent under the same rule as `feeSource`.
   */
  metamaskFeeDiscountBips?: number;

  /**
   * MetaMask fee rate before `metamaskFeeDiscountBips` was applied, as a
   * decimal (e.g. 0.001 for 0.1%). Equal to `metamaskFeeRate` when no discount
   * applied. Use it to show the original fee next to the discounted one;
   * `metamaskFeeRate` is the rate the order is charged.
   *
   * Absent under the same rule as `feeSource`.
   */
  undiscountedMetamaskFeeRate?: number;

  /**
   * Lowest MetaMask fee rate this placement can be charged, as a decimal.
   * Some venues guarantee a minimum total (venue fee plus the MetaMask
   * fee), so a deep discount can price below what the venue allows; the
   * signing path then charges the floor instead of the resolved rate.
   * The quote reports the same floor the signing path applies, so the
   * quoted rate is the rate the order pays. Absent when no floor applies.
   */
  metamaskFeeFloorRate?: number;

  /**
   * Highest MetaMask fee rate this placement can carry, as a decimal —
   * the venue's or the user's approved maximum, whichever is smaller.
   * A resolved rate above it is clamped on the wire, so the quote reports
   * the clamp too. Absent when no cap applies beyond the default fee.
   */
  metamaskFeeCapRate?: number;

  // Optional detailed breakdown for transparency
  breakdown?: {
    baseFeeRate: number;
    volumeTier?: string;
    volumeDiscount?: number;
    stakingDiscount?: number;
  };

  /**
   * Read-only subscription fee-waiver preview, sourced from the same cached
   * benefits snapshot the fee resolver uses. Present only when the controller
   * has a subscription source wired.
   *
   * Surfacing this never mutates the cap or the cache. The rates above *are*
   * adjusted from the unified fee resolution — including this waiver when it
   * wins — so they reflect what the order will be charged rather than the
   * undiscounted builder fee. Pass `FeeCalculationParams.amount` to get the
   * rate an order of that size actually pays.
   */
  subscription?: PerpsSubscriptionFeeWaiverStatus;
};

/**
 * Usage state of the perps fee waiver on a subscription benefits snapshot.
 */
export type PerpsSubscriptionUsage = 'available' | 'exhausted';

/**
 * Subscription benefits as returned by `GET /v1/profiles/{profileId}/benefits`.
 *
 * The perps controller never performs this request itself — the client owns the
 * Profile JWT and injects the read through
 * {@link PerpsPlatformDependencies.subscription}. Only the fields the perps fee
 * waiver depends on are modelled here.
 */
export type PerpsSubscriptionBenefits = {
  /** Subscription status; only `active` can pass the eligibility gate. */
  status: string;

  /** Perps fee waiver entitlement and its remaining allowance. */
  perpsFeeWaiver?: {
    /** Whether the plan entitles this profile to the perps fee waiver. */
    entitled: boolean;

    /** Backend usage state; only `available` can pass the eligibility gate. */
    usage?: PerpsSubscriptionUsage;

    /**
     * Set by the backend once the notional cap is crossed. Honored on the next
     * cache refresh — there is no client-held reservation to release.
     */
    exhausted?: boolean;

    /** Notional (USD) still covered by the waiver, for fee previews. */
    remainingNotionalUsd?: number;
  };
};

/**
 * Why the subscription fee waiver did or did not apply, plus the remaining
 * allowance for fee previews. Derived purely from the cached benefits snapshot.
 */
export type PerpsSubscriptionFeeWaiverStatus = {
  /** True only when every condition of the eligibility gate passed. */
  eligible: boolean;

  /**
   * Gate outcome:
   * - `eligible` — every condition passed
   * - `no-source` — no subscription dependency is wired
   * - `not-hydrated` — nothing cached yet; a refresh was kicked off
   * - `stale` — the cached snapshot is past the hard-stale ceiling
   * - `no-subscription` — the read succeeded but reported no subscription at
   *   all (signed out, or no profile)
   * - `inactive` — subscription status is not `active`
   * - `not-entitled` — the plan does not include the perps fee waiver
   * - `exhausted` — the backend reported the notional cap as spent
   */
  reason:
    | 'eligible'
    | 'no-source'
    | 'not-hydrated'
    | 'stale'
    | 'no-subscription'
    | 'inactive'
    | 'not-entitled'
    | 'exhausted';

  /** Notional (USD) still covered by the waiver, when the backend reports it. */
  remainingNotionalUsd?: number;
};

/**
 * Fee source that won the unified resolver.
 *
 * `rewards` covers the account-scoped VIP and season discount. `grant` is an
 * independent route-scoped trading-fee grant supplied by RewardsController.
 */
export type PerpsFeeSource = 'default' | 'rewards' | 'grant' | 'subscription';

/**
 * Provider route for resolving route-specific fee candidates.
 */
export type PerpsFeeResolverScope = {
  providerId: string;
  isTestnet: boolean;
};

/**
 * Independent RewardsController fee candidate for one exact provider route.
 */
export type PerpsTradingFeeGrant = PerpsFeeResolverScope & {
  /** Absolute MetaMask builder fee, in basis points. */
  feeBips: number;

  /** Expiry as a Unix timestamp in milliseconds. */
  expiresAt: number;
};

/**
 * Outcome of the unified fee resolver.
 */
export type PerpsFeeResolution = {
  /** Winning MetaMask builder fee, in basis points (lowest across sources). */
  feeBips: number;

  /**
   * Winning fee expressed as a discount off the default builder fee, in basis
   * points — the unit providers consume. `undefined` when no source resolved
   * (e.g. rewards state has not hydrated and no subscription waiver applies),
   * so callers do not treat it as a definitive "no discount" answer.
   */
  discountBips: number | undefined;

  /** Source that produced the winning fee. */
  source: PerpsFeeSource;

  /** Subscription gate outcome, always populated for observability. */
  subscription: PerpsSubscriptionFeeWaiverStatus;

  /**
   * How much of the order the subscription allowance covered, when the
   * subscription source won.
   *
   * `full` waives the whole MetaMask builder fee; `partial` charges the fee on
   * the share the allowance did not cover. Absent when another source won.
   */
  subscriptionWaiverKind?: 'full' | 'partial';

  /**
   * Order notional (USD) the subscription allowance covered, when the backend
   * bounded the allowance and the caller supplied an order notional.
   */
  subscriptionCoveredNotionalUsd?: number;
};

export type Funding = {
  symbol: string; // Asset symbol (e.g., 'ETH', 'BTC')
  amountUsd: string; // Funding amount in USD (positive = received, negative = paid)
  rate?: string; // Funding rate applied (undefined when not available from provider)
  timestamp: number; // Funding payment timestamp
  /** Older payments from this venue may remain beyond the read budget. */
  historyTruncated?: true;
  transactionHash?: string; // Present only if it identifies a real transaction
  providerId?: PerpsProviderType; // Venue that served this row (injected by aggregator)
};

/**
 * Selects the provider route whose withdrawal destination should be resolved.
 * Accepts the same optional route `withdraw` accepts.
 */
export type ResolveWithdrawalRouteParams = {
  providerId?: PerpsProviderType;
};

/**
 * The venue a withdrawal will sign on, or the same refusal `withdraw` returns
 * when several venues are registered and no route is named.
 */
export type WithdrawalRoute =
  | { status: 'resolved'; providerId: PerpsProviderType }
  | {
      status: 'route_required';
      error: Extract<PerpsErrorCode, 'PROVIDER_ROUTE_REQUIRED'>;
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
   * Check the selected wallet’s venue registration once, without signing.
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

// ============================================================================
// Sub-module type re-exports
// These types live in separate files within types/ and need to be accessible
// from the root barrel via `export * from './types.js'`.
// ============================================================================
// `export type *` marks the files that hold only types. The `export *` files
// also hold runtime values, such as enums.
export type * from './access.js';
export type * from './account.js';
export type * from './advancedOrders.js';
export type * from './aggregation.js';
export type * from './capabilities.js';
export type * from './orders.js';
export type * from './perps-types.js';
export * from './platform.js';
export type * from './positions.js';
export type * from './recovery.js';
export type * from './risk.js';
export * from './streams.js';
export * from './transactionTypes.js';
// hyperliquid-types: selective export to avoid OrderType clash with main types
export type {
  HyperLiquidAbstractionMode,
  AssetPosition,
  SpotBalance,
  PerpsUniverse,
  PerpsAssetCtx,
  PredictedFunding,
  FrontendOrder,
  SDKOrderParams,
  ClearinghouseStateResponse,
  SpotClearinghouseStateResponse,
  MetaResponse,
  FrontendOpenOrdersResponse,
  AllMidsResponse,
  MetaAndAssetCtxsResponse,
  PredictedFundingsResponse,
  SpotMetaResponse,
} from './hyperliquid-types.js';

export type {
  ExchangeAccountStatus,
  ExchangeAccountStatusState,
  RefreshVenueAccountParams,
  RefreshVenueAccountResult,
} from './exchangeAccountStatus.js';

export type {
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
  PerpsCalldataUpdate,
  PerpsEvmCall,
  PerpsRequiredAsset,
} from './depositBuilders.js';
