import type { HyperLiquidMarginTier } from '../utils/hyperLiquidPositionPreview.js';
import type { PerpsProviderType } from './provider.js';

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
