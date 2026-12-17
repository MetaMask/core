/**
 * Shared types, constants, and utilities for the API Platform Client.
 */

import type { FetchQueryOptions, QueryClient } from '@tanstack/query-core';

// ============================================================================
// SHARED TYPES
// ============================================================================

/**
 * Pagination info for paginated responses
 */
export type PageInfo = {
  count: number;
  hasNextPage: boolean;
  cursor?: string;
};

/**
 * Supported currencies for Price API
 */
export type SupportedCurrency =
  // Crypto
  | 'btc'
  | 'eth'
  | 'ltc'
  | 'bch'
  | 'bnb'
  | 'eos'
  | 'xrp'
  | 'xlm'
  | 'link'
  | 'dot'
  | 'yfi'
  // Fiat
  | 'usd'
  | 'aed'
  | 'ars'
  | 'aud'
  | 'bdt'
  | 'bhd'
  | 'bmd'
  | 'brl'
  | 'cad'
  | 'chf'
  | 'clp'
  | 'cny'
  | 'czk'
  | 'dkk'
  | 'eur'
  | 'gbp'
  | 'gel'
  | 'hkd'
  | 'huf'
  | 'idr'
  | 'ils'
  | 'inr'
  | 'jpy'
  | 'krw'
  | 'kwd'
  | 'lkr'
  | 'mmk'
  | 'mxn'
  | 'myr'
  | 'ngn'
  | 'nok'
  | 'nzd'
  | 'php'
  | 'pkr'
  | 'pln'
  | 'rub'
  | 'sar'
  | 'sek'
  | 'sgd'
  | 'thb'
  | 'try'
  | 'twd'
  | 'uah'
  | 'vef'
  | 'vnd'
  | 'zar';

/**
 * Market data details from Price API spot-prices endpoint
 */
export type MarketDataDetails = {
  /** Current price in the requested currency */
  price: number;
  /** Currency code (e.g., 'ETH', 'USD') */
  currency: string;
  /** 24h price change amount */
  priceChange1d: number;
  /** 24h price change percentage */
  pricePercentChange1d: number;
  /** 1h price change percentage */
  pricePercentChange1h: number;
  /** 7d price change percentage */
  pricePercentChange7d: number;
  /** 14d price change percentage */
  pricePercentChange14d: number;
  /** 30d price change percentage */
  pricePercentChange30d: number;
  /** 200d price change percentage */
  pricePercentChange200d: number;
  /** 1y price change percentage */
  pricePercentChange1y: number;
  /** Market capitalization */
  marketCap: number;
  /** Market cap 24h change percentage */
  marketCapPercentChange1d: number;
  /** All-time high price */
  allTimeHigh: number;
  /** All-time low price */
  allTimeLow: number;
  /** 24h high price */
  high1d: number;
  /** 24h low price */
  low1d: number;
  /** Total trading volume */
  totalVolume: number;
  /** Circulating supply */
  circulatingSupply: number;
  /** Diluted market cap */
  dilutedMarketCap: number;
};

// ============================================================================
// CLIENT OPTIONS
// ============================================================================

export type ApiPlatformClientOptions = {
  /** Client product identifier (e.g., 'metamask-extension') */
  clientProduct: string;
  /** Optional client version */
  clientVersion?: string;
  /** Function to get bearer token for authenticated requests */
  getBearerToken?: () => Promise<string | undefined>;
  /**
   * Max time (ms) to wait for `getBearerToken` before sending the request
   * unauthenticated. The token keeps resolving in the background and is used by
   * later requests. Set to `0` to always wait for the token.
   * Defaults to {@link DEFAULT_AUTH_TOKEN_TIMEOUT}.
   */
  authTokenTimeout?: number;
  /** Optional custom QueryClient instance */
  queryClient?: QueryClient;
  /**
   * Optional overrides for the API base URLs. Any service not specified falls
   * back to the production URL in {@link API_URLS}. Useful for pointing
   * clients at dev/local backend environments (e.g. via client env vars).
   */
  apiUrls?: Partial<ApiUrls>;
};

/** Map of API service names to their base URLs. */
export type ApiUrls = { [Service in keyof typeof API_URLS]: string };

/**
 * Options for API fetch and query methods.
 * Extends TanStack Query options (e.g. select, initialPageParam, retry) so callers
 * can pass them through to useQuery / useInfiniteQuery. queryKey and queryFn are
 * always set by the client and cannot be overridden.
 * staleTime and gcTime are explicitly number (not function) so that client defaults apply without type conflicts.
 */
export type FetchOptions = {
  /** Custom stale time (ms). */
  staleTime?: number;
  /** Custom GC time (ms). */
  gcTime?: number;
  /**
   * When true, bypass caching for this request: the client-side query cache is
   * skipped (stale time defaults to 0) and, on endpoints that support it, a
   * random `bypassServerCache` query param is appended so server-side HTTP caches
   * (keyed on the full URL) miss. Use sparingly — only when a hard refresh is
   * required, e.g. right after a transaction confirms.
   */
  bypassServerCache?: boolean;
  /**
   * Config Registry service profile ID to send as the `x-mm-service-profile`
   * header (e.g. `assets--assets-controller`). The API merges the profile's
   * static query params for its service into the request. Requests with a
   * profile are cached separately from requests without one.
   *
   * Only honoured by `prices.fetchV3SpotPrices`, `tokens.fetchV3Assets` and
   * `token.fetchV2Assets` (and their `get*QueryOptions` counterparts); other
   * methods ignore it.
   */
  serviceProfile?: string;
} & Partial<
  Omit<
    FetchQueryOptions<unknown, Error, unknown>,
    'queryKey' | 'queryFn' | 'staleTime' | 'gcTime'
  >
> & {
    /** Allowed for infinite query options (e.g. useInfiniteQuery). */
    initialPageParam?: unknown;
  };

/**
 * Returns options with queryKey and queryFn omitted, for merging into
 * get*QueryOptions return values without overwriting the client's queryKey/queryFn.
 * Return type is intentionally loose so that spreading into FetchQueryOptions<T>
 * does not conflict with T-specific option types (e.g. select, staleTime).
 *
 * @param options - Optional FetchOptions from the caller.
 * @returns Options safe to spread into query options, or undefined.
 */
export function getQueryOptionsOverrides(
  options?: FetchOptions,
): Record<string, unknown> | undefined {
  if (options === null || options === undefined) {
    return undefined;
  }
  const {
    queryKey: _qk,
    queryFn: _qf,
    bypassServerCache: _bc,
    serviceProfile: _sp,
    ...rest
  } = options as FetchOptions & {
    queryKey?: unknown;
    queryFn?: unknown;
  };
  return rest;
}

// ============================================================================
// CONSTANTS
// ============================================================================

/** API Base URLs */
export const API_URLS = {
  ACCOUNTS: 'https://accounts.api.cx.metamask.io',
  PRICES: 'https://price.api.cx.metamask.io',
  TOKEN: 'https://token.api.cx.metamask.io',
  TOKENS: 'https://tokens.api.cx.metamask.io',
} as const;

/** Stale times for different data types (ms) */
export const STALE_TIMES = {
  PRICES: 30 * 1000, // 30 seconds
  BALANCES: 60 * 1000, // 1 minute
  NETWORKS: 10 * 60 * 1000, // 10 minutes
  SUPPORTED_NETWORKS: 30 * 60 * 1000, // 30 minutes
  TOKEN_METADATA: 5 * 60 * 1000, // 5 minutes
  TOKEN_LIST: 10 * 60 * 1000, // 10 minutes
  EXCHANGE_RATES: 5 * 60 * 1000, // 5 minutes
  TRENDING: 2 * 60 * 1000, // 2 minutes
  TRANSACTIONS: 30 * 1000, // 30 seconds
  DEFAULT: 30 * 1000, // 30 seconds
} as const;

/**
 * Default max time (ms) to wait for the bearer token before falling back to an
 * unauthenticated request.
 */
export const DEFAULT_AUTH_TOKEN_TIMEOUT = 500;

/** Garbage collection times (ms) */
export const GC_TIMES = {
  DEFAULT: 5 * 60 * 1000, // 5 minutes
  EXTENDED: 30 * 60 * 1000, // 30 minutes
  SHORT: 2 * 60 * 1000, // 2 minutes
} as const;

/** Retry configuration */
export const RETRY_CONFIG = {
  MAX_RETRIES: 3,
  BASE_DELAY: 1000,
  MAX_DELAY: 5_000,
} as const;

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

/**
 * Calculate retry delay with exponential backoff and jitter.
 *
 * @param attemptIndex - The current retry attempt (0-indexed).
 * @returns The delay in milliseconds before the next retry.
 */
export function calculateRetryDelay(attemptIndex: number): number {
  const delay = Math.min(
    RETRY_CONFIG.BASE_DELAY * 2 ** attemptIndex,
    RETRY_CONFIG.MAX_DELAY,
  );
  return delay / 2 + Math.random() * (delay / 2);
}

/**
 * Determine if a failed request should be retried.
 *
 * @param failureCount - The number of failures so far (1 = first failure).
 * @param error - The error from the failed request.
 * @returns True if the request should be retried, false otherwise.
 */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  // Allow up to MAX_RETRIES retries (e.g., MAX_RETRIES=3 means 4 total attempts)
  if (failureCount > RETRY_CONFIG.MAX_RETRIES) {
    return false;
  }

  if (error instanceof Error && 'status' in error) {
    const { status } = error as { status: number };
    // Don't retry 4xx except 429 (rate limit) and 408 (timeout)
    if (status >= 400 && status < 500 && status !== 429 && status !== 408) {
      return false;
    }
  }
  return true;
}

// ============================================================================
// HTTP ERROR
// ============================================================================

export class HttpError extends Error {
  readonly status: number;

  readonly statusText: string;

  readonly url: string;

  readonly body: unknown;

  constructor(
    message: string,
    status: number,
    statusText: string,
    url: string,
    body?: unknown,
  ) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.statusText = statusText;
    this.url = url;
    this.body = body;
  }
}
