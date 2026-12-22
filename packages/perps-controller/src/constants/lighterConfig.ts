/**
 * Lighter Protocol Configuration Constants
 *
 * Endpoints, chain ids, transaction type codes and signer defaults for the
 * zkLighter integration. Values verified against the public API
 * (https://apidocs.lighter.xyz) and lighter-python `endpoint_profiles.py`.
 */

import type { Hex } from '@metamask/byte-utils';
import type { CaipAssetType, CaipChainId } from '@metamask/utils';

import type {
  LighterEndpoints,
  LighterNetwork,
  LighterOrderBookMeta,
} from '../types/lighter-types.js';

// ============================================================================
// Network Constants
// ============================================================================

/**
 * zkLighter L2 chain ids (protocol-level, not EVM chain ids).
 */
export const LIGHTER_MAINNET_CHAIN_ID = 304;
export const LIGHTER_TESTNET_CHAIN_ID = 300;

/**
 * Get the zkLighter chain id for a network.
 *
 * @param network - The Lighter network environment (mainnet or testnet).
 * @returns The zkLighter chain id for the specified network.
 */
export function getLighterChainId(network: LighterNetwork): number {
  return network === 'testnet'
    ? LIGHTER_TESTNET_CHAIN_ID
    : LIGHTER_MAINNET_CHAIN_ID;
}

// ============================================================================
// API Endpoints
// ============================================================================

/**
 * Lighter REST and WebSocket endpoints
 */
export const LIGHTER_ENDPOINTS: LighterEndpoints = {
  mainnet: {
    http: 'https://mainnet.zklighter.elliot.ai',
    ws: 'wss://mainnet.zklighter.elliot.ai/stream',
  },
  testnet: {
    http: 'https://api.testnet.lighter.xyz',
    ws: 'wss://api.testnet.lighter.xyz/stream',
  },
};

/**
 * Get HTTP endpoint for a network.
 *
 * @param network - The Lighter network environment (mainnet or testnet).
 * @returns The HTTP API base URL for the specified network.
 */
export function getLighterHttpEndpoint(network: LighterNetwork): string {
  return LIGHTER_ENDPOINTS[network].http;
}

/**
 * Get the WebSocket stream endpoint for a network.
 *
 * @param network - The Lighter network environment (mainnet or testnet).
 * @returns The WebSocket stream URL for the specified network.
 */
export function getLighterWsEndpoint(network: LighterNetwork): string {
  return LIGHTER_ENDPOINTS[network].ws;
}

/** L2 transaction type: Transfer (funds move to another Lighter account). */
export const LIGHTER_TX_TYPE_TRANSFER = 12;

/** L2 transaction type: Withdraw (funds exit to L1). */
export const LIGHTER_TX_TYPE_WITHDRAW = 13;

/** L2 transaction type: ModifyOrder (reprice/resize a resting order). */
export const LIGHTER_TX_TYPE_MODIFY_ORDER = 17;

/** L2 transaction type: ApproveIntegrator (authorize a partner's fees). */
export const LIGHTER_TX_TYPE_APPROVE_INTEGRATOR = 45;

/** USDC asset ID for L2 withdrawals, reported by assetDetails on both networks. */
export const LIGHTER_USDC_ASSET_INDEX = 3;

/** USDC index in the L1 bridge ABI, independent of the L2 asset catalog. */
export const LIGHTER_L1_USDC_ASSET_INDEX = 3;

/** Perps route type passed to the ZkLighter L1 `deposit` call. */
export const LIGHTER_PERPS_ROUTE_TYPE = 0;

/** USDC base units per whole token (ERC-20 decimals on Ethereum mainnet). */
export const LIGHTER_USDC_DECIMALS = 6;

/**
 * CAIP-19 asset identifier of Lighter's perps USDC balance, as MetaMask Pay
 * treats it as a source asset for withdrawals and existing-account deposits.
 */
export const LIGHTER_USDC_ASSET_ID = 'lighter:mainnet/perps:usdc';

/** ZkLighter L1 `deposit(address,uint16,uint8,uint256)` selector. */
export const LIGHTER_L1_DEPOSIT_SELECTOR = '0x8a857083';

/** ERC-20 `approve(address,uint256)` selector. */
export const ERC20_APPROVE_SELECTOR = '0x095ea7b3';

/**
 * Candle resolutions Lighter serves natively (subset of CandlePeriod values).
 */
export const LIGHTER_SUPPORTED_RESOLUTIONS: ReadonlySet<string> = new Set([
  '1m',
  '5m',
  '15m',
  '30m',
  '1h',
  '4h',
  '12h',
  '1d',
]);

/**
 * Millisecond span per supported resolution (range computation for candles).
 */
export const LIGHTER_RESOLUTION_MS: Record<string, number> = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '30m': 1_800_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '12h': 43_200_000,
  '1d': 86_400_000,
};

// ============================================================================
// L2 Transaction Types (types/txtypes/constants.go)
// ============================================================================

export const LIGHTER_TX_TYPE_CHANGE_PUB_KEY = 8;
export const LIGHTER_TX_TYPE_CREATE_ORDER = 14;
export const LIGHTER_TX_TYPE_CANCEL_ORDER = 15;
export const LIGHTER_TX_TYPE_CANCEL_ALL_ORDERS = 16;

/** Documented Lighter transaction status values. */
export const LIGHTER_TRANSACTION_STATUS = {
  Failed: 0,
  Pending: 1,
  Executed: 2,
  PendingFinal: 3,
} as const;

export type LighterTransactionOutcome =
  | 'failed'
  | 'pending'
  | 'executed'
  | 'pending-final';

/**
 * Decode the venue transaction status without treating undocumented values
 * as terminal.
 *
 * @param status - Raw status from the transaction endpoint.
 * @returns The documented outcome, or null for an unknown value.
 */
export function getLighterTransactionOutcome(
  status: unknown,
): LighterTransactionOutcome | null {
  switch (status) {
    case LIGHTER_TRANSACTION_STATUS.Failed:
      return 'failed';
    case LIGHTER_TRANSACTION_STATUS.Pending:
      return 'pending';
    case LIGHTER_TRANSACTION_STATUS.Executed:
      return 'executed';
    case LIGHTER_TRANSACTION_STATUS.PendingFinal:
      return 'pending-final';
    default:
      return null;
  }
}

// ============================================================================
// Order enums (wire values expected by `_signCreateOrder`)
// ============================================================================

/** The pinned signer represents execution and trigger prices as uint32. */
export const LIGHTER_MAX_WIRE_PRICE = 4_294_967_295;

export const LIGHTER_ORDER_TYPE_LIMIT = 0;
export const LIGHTER_ORDER_TYPE_MARKET = 1;
export const LIGHTER_ORDER_TYPE_STOP_LOSS = 2;
export const LIGHTER_ORDER_TYPE_STOP_LOSS_LIMIT = 3;
export const LIGHTER_ORDER_TYPE_TAKE_PROFIT = 4;
export const LIGHTER_ORDER_TYPE_TAKE_PROFIT_LIMIT = 5;

/** Native parent plus one attached child (OTO). */
export const LIGHTER_GROUPING_ONE_TRIGGERS_THE_OTHER = 1;
/** Native parent plus mutually cancelling attached children (OTOCO). */
export const LIGHTER_GROUPING_ONE_TRIGGERS_OCO = 3;

/** Grouped-orders grouping type: one-cancels-the-other (OCO). */
export const LIGHTER_GROUPING_ONE_CANCELS_THE_OTHER = 2;

/** L2 transaction type: CreateGroupedOrders (e.g. OCO TP/SL pairs). */
export const LIGHTER_TX_TYPE_CREATE_GROUPED_ORDERS = 28;

/** L2 transaction type: UpdateMargin (isolated margin add/remove). */
export const LIGHTER_TX_TYPE_UPDATE_MARGIN = 29;

/** L2 transaction type: UpdateLeverage (per-market IMF + margin mode). */
export const LIGHTER_TX_TYPE_UPDATE_LEVERAGE = 20;

export const LIGHTER_TIME_IN_FORCE_IMMEDIATE_OR_CANCEL = 0;
export const LIGHTER_TIME_IN_FORCE_GOOD_TILL_TIME = 1;
export const LIGHTER_TIME_IN_FORCE_POST_ONLY = 2;

/** Default pending expiry for GTT and trigger orders (per lighter SDKs). */
export const LIGHTER_ORDER_EXPIRY_NONE = -1;
/** Sentinel for "no trigger price". */
export const LIGHTER_NO_TRIGGER_PRICE = 0;

// ============================================================================
// Signer / key derivation
// ============================================================================

/**
 * Default API key slot used by the MetaMask integration.
 * Slots 0-2 are commonly used by Lighter's own frontends; a dedicated
 * slot avoids clobbering keys registered by other clients.
 */
export const LIGHTER_DEFAULT_API_KEY_INDEX = 7;
/** Inclusive venue range available for trading API keys. */
export const LIGHTER_MIN_TRADING_API_KEY_INDEX = 2;
export const LIGHTER_MAX_TRADING_API_KEY_INDEX = 254;
/** Bounded number of trading slots scanned for account-local recovery state. */
export const LIGHTER_TRADING_API_KEY_COUNT =
  LIGHTER_MAX_TRADING_API_KEY_INDEX - LIGHTER_MIN_TRADING_API_KEY_INDEX + 1;
/** Bound registration visibility reads before returning a retryable failure. */
export const LIGHTER_KEY_REGISTRATION_VISIBILITY_TIMEOUT_MS = 10_000;
export const LIGHTER_KEY_REGISTRATION_VISIBILITY_POLL_MS = 250;
export const LIGHTER_KEY_REGISTRATION_VISIBILITY_MAX_ATTEMPTS =
  LIGHTER_KEY_REGISTRATION_VISIBILITY_TIMEOUT_MS /
  LIGHTER_KEY_REGISTRATION_VISIBILITY_POLL_MS;
/** Maximum newest-first complete fill history retained for late subscribers. */
export const LIGHTER_FILL_REPLAY_LIMIT = 100;

// ============================================================================
// REST API Configuration
// ============================================================================

/**
 * HTTP request timeout in milliseconds
 */
export const LIGHTER_HTTP_TIMEOUT_MS = 10000;

/** Default number of rows for a recent funding or fills read. */
export const LIGHTER_HISTORY_DEFAULT_LIMIT = 50;

/** Venue maximum per REST funding or fills page. */
export const LIGHTER_HISTORY_MAX_PAGE_SIZE = 100;

/** Keep one funding refresh from monopolizing the authenticated REST queue. */
export const LIGHTER_FUNDING_PAGE_BUDGET = 5;

/** Stop a cursor walk that never reaches the requested history boundary. */
export const LIGHTER_HISTORY_PAGE_CAP = 100;

/** Conservative REST body limit (venue maximum: 50 transactions). */
export const LIGHTER_REST_BATCH_SIZE = 15;

/** Must accommodate a full REST batch and previously persisted ledgers. */
export const LIGHTER_NONCE_LEDGER_LIMIT = 16;

/**
 * Most trades `GET /api/v1/recentTrades` returns; a larger `limit` is rejected.
 */
export const LIGHTER_RECENT_TRADES_MAX_LIMIT = 100;

/**
 * Interval for polling REST prices (no WS subscription in the POC)
 */
export const LIGHTER_PRICE_POLLING_INTERVAL_MS = 5000;

/**
 * Standard-account REST budget: Lighter allows 60 requests per minute per IP
 * and per L1 address, and answers 429 or 405 above it.
 *
 * TODO: This is the Standard tier's client-side budget, not the account
 * tier's. Higher tiers carry much larger server-side buckets (the MetaMask
 * tiers own a dedicated sendTx bucket; Plus allows 4,000 sendTx and 24,000
 * read-only weighted requests per minute). Size this budget from the
 * resolved account tier; the budget is owned elsewhere.
 */
export const LIGHTER_REST_REQUESTS_PER_MINUTE = 60;

/** Sliding window the REST budget is counted over. */
export const LIGHTER_REST_BUDGET_WINDOW_MS = 60_000;

/** First cooldown after a 429/405 without Retry-After; doubles per strike. */
export const LIGHTER_RATE_LIMIT_BASE_COOLDOWN_MS = 1_000;

/** Longest cooldown after repeated 429/405 responses. */
export const LIGHTER_RATE_LIMIT_MAX_COOLDOWN_MS = 60_000;

/** Consecutive 5xx responses after which Lighter health reports degraded. */
export const LIGHTER_SERVER_ERROR_DEGRADED_THRESHOLD = 3;

// ============================================================================
// WebSocket stream lifecycle
// ============================================================================

/**
 * Wait after a channel's last listener leaves before unsubscribing it, so
 * quick back-and-forth between markets does not churn frames (Lighter counts
 * them against 200 messages per minute per IP).
 */
export const LIGHTER_CHANNEL_RELEASE_DELAY_MS = 5_000;

/** Default time the shared socket stays open after its last listener leaves. */
export const LIGHTER_SOCKET_IDLE_CLOSE_MS = 30_000;

/** First reconnect delay after the socket drops; doubles per attempt. */
export const LIGHTER_RECONNECT_BASE_DELAY_MS = 1_000;

/** Longest reconnect delay. */
export const LIGHTER_RECONNECT_MAX_DELAY_MS = 30_000;

/** How long the socket may stay down with listeners before health degrades. */
export const LIGHTER_SOCKET_DOWN_GRACE_MS = 10_000;

/** Bounded discovery while Lighter account streams await a first deposit. */
export const LIGHTER_ACCOUNT_DISCOVERY_CONFIG = {
  InitialIntervalMs: 3_000,
  MaxIntervalMs: 15_000,
  DeadlineMs: 180_000,
} as const;

/** Bounded re-mint when a reconnect fails to re-subscribe the orders channel. */
export const LIGHTER_ORDERS_RESUBSCRIBE_RETRY = {
  DelayMs: 5_000,
  MaxAttempts: 3,
} as const;

/**
 * Maximum leverage placeholder until per-market margin fractions are wired.
 */
export const LIGHTER_MAX_LEVERAGE = 50;

/**
 * TTL for the authoritative per-market margin-metadata cache used by
 * explicit leverage validation. Without expiry, metadata fetched once
 * (e.g. an older, higher max) would keep validating later-overlimit
 * leverage for the whole session; the venue cap remains the final
 * enforcement either way.
 */
export const LIGHTER_MARGIN_METADATA_TTL_MS = 60_000;

/**
 * Prefix marking venue-data integrity failures (malformed numeric fields
 * in venue payloads). These must fail closed and surface — never degrade
 * into silently-coerced values or empty reads.
 */
export const LIGHTER_DATA_INTEGRITY_PREFIX = 'Invalid Lighter venue data:';

/** Full-string decimal/scientific literal (optional sign and exponent). */
const LIGHTER_STRICT_DECIMAL_PATTERN =
  /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/u;

/**
 * Parse a numeric string STRICTLY: the entire trimmed string must be a
 * decimal/scientific literal. parseFloat prefix-parses, so '0.1oops'
 * would silently become 0.1.
 *
 * Accepts unknown because venue REST payloads are type-cast without
 * runtime validation: a missing/null/numeric field must yield null (for
 * the caller's explicit error path), never a TypeError that generic
 * catches misclassify as an ordinary read failure.
 *
 * Note: '1e999' matches the literal pattern and parses to Infinity —
 * callers own the finiteness check.
 *
 * @param value - Raw value from params or a venue payload.
 * @returns The parsed number, or null when the value is not a string
 * containing a pure numeric literal.
 */
export function parseLighterStrictDecimal(value: unknown): number | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return LIGHTER_STRICT_DECIMAL_PATTERN.test(trimmed)
    ? parseFloat(trimmed)
    : null;
}

// ============================================================================
// Size / price integerization
// ============================================================================

/**
 * Convert a human-readable amount to the integer representation expected by
 * the Lighter signer for a given number of supported decimals.
 *
 * @param value - Human-readable amount (e.g. 0.05 SOL, 187.25 USDC).
 * @param decimals - `supportedSizeDecimals` / `supportedPriceDecimals`
 * from the market metadata.
 * @returns Integer wire value (e.g. 0.05 @ 5 decimals -> 5000).
 */
export function toLighterInteger(value: number, decimals: number): number {
  const scaled = Math.round(value * 10 ** decimals);
  // Fail closed on wire-format overflow: a huge-but-finite value scales to
  // an unsafe integer (or Infinity) and would stringify as '1e+305' inside
  // signer params.
  if (!Number.isSafeInteger(scaled)) {
    throw new Error(
      `Value ${value} is outside Lighter's integer range at ${decimals} decimals`,
    );
  }
  // NOTE: this is a generic converter — zero and negative results are
  // valid here. Positive-intent policy for signer-bound values lives in
  // the provider's internal wire wrapper.
  return scaled;
}

/**
 * Convert an integer wire value back to a human-readable amount.
 *
 * @param value - Integer wire value.
 * @param decimals - Supported decimals from the market metadata.
 * @returns Human-readable amount.
 */
export function fromLighterInteger(value: number, decimals: number): number {
  return value / 10 ** decimals;
}

/**
 * Check the size precision accepted by the maker sizing calculation.
 *
 * @param decimals - Venue size decimals.
 * @returns Whether the value can be used as a size precision.
 */
export function isLighterOrderSizeDecimals(decimals: number): boolean {
  // Number.toFixed accepts up to 100 fractional digits.
  return Number.isSafeInteger(decimals) && decimals >= 0 && decimals <= 100;
}

/**
 * Read both maker minimums as a pair. Sizing requires both values.
 *
 * @param market - Market metadata from `orderBooks`.
 * @returns The parsed minimums, or null when either is invalid.
 */
export function getLighterMakerMinimums(
  market: Pick<LighterOrderBookMeta, 'minBaseAmount' | 'minQuoteAmount'>,
): { minBase: number; minQuote: number } | null {
  const minBase = parseLighterStrictDecimal(market.minBaseAmount);
  const minQuote = parseLighterStrictDecimal(market.minQuoteAmount);
  if (
    minBase === null ||
    !Number.isFinite(minBase) ||
    minBase <= 0 ||
    minQuote === null ||
    !Number.isFinite(minQuote) ||
    minQuote <= 0
  ) {
    return null;
  }
  return { minBase, minQuote };
}

/**
 * Compute the minimum order base size for a market that satisfies both
 * `minBaseAmount` and `minQuoteAmount` at a given price.
 *
 * @param market - Market metadata from `orderBooks`.
 * @param price - Order price (human units).
 * @returns Base size in human units, rounded up to the market's size step.
 */
export function computeLighterMinOrderSize(
  market: Pick<
    LighterOrderBookMeta,
    'minBaseAmount' | 'minQuoteAmount' | 'supportedSizeDecimals'
  >,
  price: number,
): number {
  const minimums = getLighterMakerMinimums(market);
  if (
    minimums === null ||
    !Number.isFinite(price) ||
    price <= 0 ||
    !isLighterOrderSizeDecimals(market.supportedSizeDecimals)
  ) {
    throw new Error(
      `${LIGHTER_DATA_INTEGRITY_PREFIX} invalid market minimum-size metadata`,
    );
  }
  const { minBase, minQuote } = minimums;
  const step = 10 ** -market.supportedSizeDecimals;
  const byQuote = minQuote / price;
  const raw = Math.max(minBase, byQuote);
  // Small epsilon guards against float artifacts (0.1 / 1e-5 = 10000.0000002)
  // pushing the ceil one step too high.
  const units = Math.ceil(raw / step - 1e-9);
  return Number((units * step).toFixed(market.supportedSizeDecimals));
}

/**
 * L1 bridge facts per network, as reported live by
 * `GET /api/v1/layer1BasicInfo` (contract addresses) and the venue docs
 * (minimums). Mainnet settles on Ethereum and testnet on Sepolia.
 */
export const LIGHTER_BRIDGE_CONFIG = {
  mainnet: {
    /** CAIP-2 chain the bridge contract lives on (Ethereum mainnet). */
    chainId: 'eip155:1',
    assetId: LIGHTER_USDC_ASSET_ID,
    /** ZkLighter L1 contract (deposits via `deposit`, selector 0x8a857083). */
    bridgeContract: '0x3B4D794a66304F130a4Db8F2551B0070dfCf5ca7',
    /** Canonical Ethereum USDC. */
    usdcContract: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
    /** Venue-documented USDC minimums. */
    minDepositUsdc: '1',
    minWithdrawUsdc: '1',
  },
  testnet: {
    chainId: 'eip155:11155111',
    assetId: 'lighter:testnet/perps:usdc',
    bridgeContract: '0x8097184DC3855088d3FC70D1573aaB68b8B0bec5',
    usdcContract: '0x3A89B754Db3a1DD32c84E79823B2A75b5e4c5D6f',
    minDepositUsdc: '1',
    minWithdrawUsdc: '1',
  },
} as const satisfies Record<
  LighterNetwork,
  {
    chainId: CaipChainId;
    assetId: CaipAssetType;
    bridgeContract: Hex;
    usdcContract: Hex;
    minDepositUsdc: string;
    minWithdrawUsdc: string;
  }
>;

/** Percentage of available collateral a first deposit can use. */
export const LIGHTER_FIRST_DEPOSIT_CAP_PERCENT = 90n;

/** UpdateLeverage margin-mode codes (types/txtypes constants). */
export const LIGHTER_MARGIN_MODE_CROSS = 0;
export const LIGHTER_MARGIN_MODE_ISOLATED = 1;

/** Account trading mode 0 (Simple); 1 is a Unified Trading Account (UTA). */
export const LIGHTER_ACCOUNT_TRADING_MODE_SIMPLE = 0;

/**
 * Scale of Lighter fee ticks: the unit every venue fee rate is expressed in
 * (`taker_fee`/`maker_fee` on trade rows, `current_*_fee_tick` on
 * `accountLimits`, `*_fee_ticks` on `feeTiers`). `1e6` ticks are 100%, so
 * `100` ticks are one basis point, and the fee charged on a perpetual fill
 * is `trade_quote_value × fee_value / 1e6` USDC
 * (https://docs.lighter.xyz/developers/integration-guides/partner-attribution).
 */
export const LIGHTER_FEE_TICK_SCALE = 1_000_000;

/**
 * Venue API error code refusing an order because the account's tier has hit
 * its trading cap (`AppErrEncouragePremium`): Standard accounts can only
 * close or reduce positions past it.
 */
export const LIGHTER_API_ERROR_TIER_TRADING_CAP = 52002;

/**
 * TTL for the cached `accountLimits` read that carries the account's tier
 * and current fee ticks. Short, so a backend tier move is picked up within
 * a minute of the next account read or fee quote.
 */
export const LIGHTER_ACCOUNT_LIMITS_TTL_MS = 60_000;

/**
 * Marker prefix for capability-gate errors (accounts this client cannot act
 * for — pool kinds and unverifiable account rows). Callers use it to
 * surface these explicitly instead of degrading them into empty state.
 */
export const LIGHTER_UNSUPPORTED_CAPABILITY_PREFIX =
  'Unsupported Lighter capability:';

/** Maximum verified venue accounts remembered per wallet/network for recovery inventory. */
export const LIGHTER_RECOVERY_ACCOUNT_INDEX_LIMIT = 64;

/** Clock slack for signed transaction expiry and venue trade provenance. */
export const LIGHTER_TX_EXPIRY_SLACK_MS = 30_000;

/** Fixed native wire bounds and bounded probe inventory limits. */
export const LIGHTER_MAX_MARKET_ID = 65535;
export const LIGHTER_MAX_BASE_AMOUNT = '281474976710655';
/** Inclusive uint48 client-order identity bound. */
export const LIGHTER_MAX_CLIENT_ORDER_INDEX = '281474976710655';
/**
 * Bits 47..32 of the client order index of MetaMask stop loss and take profit
 * orders. notify-perps decodes the same value from fills, so it must not change.
 */
export const LIGHTER_METAMASK_TAG_PREFIX = 0xa5c3;
export const LIGHTER_MAX_ORDER_PRICE = '4294967295';
export const LIGHTER_MAX_ORDER_ID = '1152921504606846975';
export const LIGHTER_MAX_DECIMALS = 255;
export const LIGHTER_MINUTE_MS = 60_000;
export const LIGHTER_NATIVE_PROBE_RECORD_LIMIT = 64;
export const LIGHTER_NATIVE_PROBE_CANCEL_LIMIT = 16;
export const LIGHTER_NATIVE_PROBE_PAGE_LIMIT = 100;
export const LIGHTER_NATIVE_PROBE_PAGE_SIZE = 100;
export const LIGHTER_CLIENT_ORDER_LOOKUP_LIMIT = 20;

/**
 * Whether a venue order identity (the ask or bid id of a trade row) is
 * usable exactly. Order ids are unsigned integers that captured mainnet
 * rows carry beyond the safe-integer range, where a JSON number is rounded;
 * the paired decimal-string form (`ask_id_str`) is then the only exact
 * form. A safe numeric id must agree with its string form when the venue
 * supplies one.
 *
 * @param value - The numeric id from the trade row.
 * @param idStr - The paired decimal-string id, when the row carries one.
 * @returns Whether the identity is exact.
 */
export function isLighterVenueOrderId(
  value: number,
  idStr: string | undefined,
): boolean {
  if (Number.isSafeInteger(value) && value >= 0) {
    return idStr === undefined || idStr === String(value);
  }
  return (
    typeof idStr === 'string' &&
    /^\d+$/u.test(idStr) &&
    BigInt(idStr) <= BigInt(LIGHTER_MAX_ORDER_ID)
  );
}

/** Shared bounded testnet native-probe notional ceiling, in USD. */
export const LIGHTER_NATIVE_PROBE_MAX_NOTIONAL = 20;

/** Settlement budget shared by every cancellation in one Scale group. */
export const LIGHTER_SCALE_SETTLEMENT_WINDOW_MS = 10_000;

/** Read-only Scale visibility cadence, also used after each placement. */
export const LIGHTER_SCALE_SETTLEMENT_POLL_MS = 250;

/** Read-only settlement budget after an exact Chase cancellation dispatch. */
export const LIGHTER_CHASE_CANCEL_SETTLEMENT_WINDOW_MS = 10_000;

/** Delay between exact Chase child reads, without another sign or send. */
export const LIGHTER_CHASE_CANCEL_SETTLEMENT_POLL_MS = 250;

/** Bounded Chase policy, distinct from native wire limits. */
export const LIGHTER_CHASE_DEFAULT_INTERVAL_MS = 15_000;
export const LIGHTER_CHASE_DEFAULT_DURATION_MS = 60_000;
export const LIGHTER_CHASE_DEFAULT_REPRICINGS = 1;
export const LIGHTER_CHASE_DEFAULT_DISTANCE_BPS = 100;
export const LIGHTER_CHASE_MIN_INTERVAL_MS = 1_000;
export const LIGHTER_CHASE_MAX_DURATION_MS = 300_000;
export const LIGHTER_CHASE_MAX_REPRICINGS = 20;
export const LIGHTER_CHASE_MAX_DISTANCE_BPS = 10_000;
export const LIGHTER_CHASE_QUOTE_MAX_AGE_MS = 5_000;
export const LIGHTER_CHASE_HANDLE_MAX_LENGTH = 128;

/** Maximum duration of a post-only crossing-check book read. */
export const LIGHTER_POST_ONLY_QUOTE_MAX_AGE_MS = 5_000;

// ============================================================================
// MetaMask tier move
// ============================================================================

/**
 * Bounded policy for the automatic MetaMask tier move.
 *
 * The move is best-effort background work: it must never block or fail
 * trading, so every failure postpones rather than retries immediately, and
 * the endpoint's own rate limit (~8 changeAccountTier calls per minute) is
 * respected with a dedicated budget on top of the shared REST budget.
 */
export const LIGHTER_TIER_MOVE_CONFIG = {
  /** changeAccountTier calls the endpoint's budget allows per window. */
  MaxCallsPerWindow: 8,
  /** Sliding window the endpoint budget is counted over. */
  BudgetWindowMs: 60_000,
  /** First postpone after a transient failure; doubles per postpone. */
  RetryBaseDelayMs: 60_000,
  /** Longest postpone; a failure this old is retried again. */
  RetryMaxDelayMs: 24 * 60 * 60 * 1000,
  /** Hold after a venue 4xx refusal before the next attempt. */
  ClientErrorHoldMs: 24 * 60 * 60 * 1000,
} as const;

/**
 * How long an order's pre-sign warm-up waits for a tier move that is on
 * its way for this account — the setup asked for the approval and the move
 * follows it — so the account's first order signs with its integrator
 * instead of integrator-less. On a decline, a wallet switch, or this
 * deadline the order proceeds integrator-less, which the Standard tier
 * accepts.
 */
export const LIGHTER_TIER_MOVE_ORDER_WAIT_MS = 10_000;

/**
 * MetaMask's per-client Lighter fee collector wallets, keyed by the client
 * each belongs to. Source of truth: the Lighter partner thread with Hasan
 * Bal (Dylan Butler's message, 2026-11-12); Lighter confirmed the fee
 * collectors stay on the Standard tier:
 *
 * - terminal:  `0x29999016d65885315c8dd28e094a2c2011313660` (index 768703)
 * - mobile:    `0x8b5a9b25cb3ffbda3c03c7ef6e93d2ffb96413ff` (index 768706)
 * - extension: `0xe0b7373f12ba62cd696469126c9b8be22714d583` (index 768705)
 *
 * These are mainnet indexes, applied on every network: skipping an account
 * can only leave its tier untouched, never damage it, while a network
 * mismatch must not send a fee collector up a tier. The GUARD is the union
 * of every client's collector, not the running client's entry — a fee
 * collector wallet may connect through any client (e.g. someone opening
 * the mobile fee wallet in Terminal), so per-repo injection would weaken
 * it. Per-client builder-fee configuration, if ever needed, can be passed
 * down separately; this skip list must stay the union.
 *
 * These collectors are also the integrator accounts the MetaMask tier
 * move's prerequisite approval must cover: the venue grants the private
 * MetaMask tier only to accounts that have approved one of them (Partner
 * Attribution), so a client's users can only reach the tier through the
 * collector that client configures.
 */
export const LIGHTER_FEE_COLLECTOR_ACCOUNT_INDEXES = {
  terminal: 768703,
  mobile: 768706,
  extension: 768705,
} as const;

/**
 * Lighter account indexes that must NEVER be moved to the MetaMask tier:
 * the union of every client's fee collector above.
 */
export const LIGHTER_TIER_MOVE_SKIP_ACCOUNT_INDEXES: readonly number[] =
  Object.values(LIGHTER_FEE_COLLECTOR_ACCOUNT_INDEXES);

// ============================================================================
// MetaMask integrator fee
// ============================================================================

/**
 * MetaMask's retail integrator fee on Lighter, in fee ticks (1e6 = 100%;
 * 100 = 1 bp). Same rate as the HyperLiquid builder fee (10 bps): the
 * unified fee resolver expresses discounts off this rate, so rewards and
 * VIP discounts apply on Lighter the way they do on HyperLiquid.
 */
export const LIGHTER_INTEGRATOR_DEFAULT_FEE_TICKS = 1_000;

/**
 * Lighter's public Premium perps fees, the highest fee any tier pays
 * (https://apidocs.lighter.xyz, `feeTiers`). The integrator floor keeps
 * the account's TOTAL fee — the tier's venue fee plus the MetaMask
 * integrator fee — from pricing below what a Premium account pays.
 */
export const LIGHTER_PREMIUM_MAKER_FEE_TICKS = 40;
export const LIGHTER_PREMIUM_TAKER_FEE_TICKS = 280;

/**
 * The venue fee each private MetaMask tier charges, in fee ticks, per the
 * Lighter partner thread. The integrator floor is derived from these
 * constants (Premium fee minus tier fee) rather than from a live
 * `accountLimits` read, so a stale or degraded tier read can never move
 * the user's MetaMask fee; a venue-side change to a tier's fee updates
 * these constants with it.
 */
export const LIGHTER_METAMASK_TIER_FEES = {
  metamask_base: { makerFeeTicks: 50, takerFeeTicks: 50 },
  metamask_vip: { makerFeeTicks: 30, takerFeeTicks: 30 },
} as const;

/**
 * Ticks in one basis point of integrator fee.
 */
export const LIGHTER_FEE_TICKS_PER_BIP = 100;

/**
 * The venue's minimum integrator fee on the private MetaMask tiers, in fee
 * ticks per side: 1 bp (`LIGHTER_FEE_TICKS_PER_BIP`). Lighter refuses an
 * attributed order whose integrator fee is lower on either side, whoever
 * the discount says, so a waived side still carries the minimum rather
 * than zero (Hasan Bal, partner thread, 2026-12-16).
 */
export const LIGHTER_INTEGRATOR_MIN_MM_TIER_FEE_TICKS =
  LIGHTER_FEE_TICKS_PER_BIP;

/**
 * The lowest MetaMask integrator fee the account's tier allows, in fee
 * ticks, per side: the tier's venue fee plus the integrator fee must
 * reach Lighter's public Premium fee, and the venue's own 1 bp per-side
 * minimum on the private MetaMask tiers binds when the derivation would
 * go below it (on MetaMask Base the maker derivation is negative, and on
 * MetaMask VIP the maker derivation is 10 ticks). Derived as
 * `LIGHTER_PREMIUM_*_FEE_TICKS - LIGHTER_METAMASK_TIER_FEES[tier].*`,
 * raised to `LIGHTER_INTEGRATOR_MIN_MM_TIER_FEE_TICKS`.
 */
export const LIGHTER_INTEGRATOR_FEE_FLOORS = {
  metamask_base: {
    makerFeeTicks: Math.max(
      LIGHTER_INTEGRATOR_MIN_MM_TIER_FEE_TICKS,
      LIGHTER_PREMIUM_MAKER_FEE_TICKS -
        LIGHTER_METAMASK_TIER_FEES.metamask_base.makerFeeTicks,
    ),
    takerFeeTicks: Math.max(
      LIGHTER_INTEGRATOR_MIN_MM_TIER_FEE_TICKS,
      LIGHTER_PREMIUM_TAKER_FEE_TICKS -
        LIGHTER_METAMASK_TIER_FEES.metamask_base.takerFeeTicks,
    ),
  },
  metamask_vip: {
    makerFeeTicks: Math.max(
      LIGHTER_INTEGRATOR_MIN_MM_TIER_FEE_TICKS,
      LIGHTER_PREMIUM_MAKER_FEE_TICKS -
        LIGHTER_METAMASK_TIER_FEES.metamask_vip.makerFeeTicks,
    ),
    takerFeeTicks: Math.max(
      LIGHTER_INTEGRATOR_MIN_MM_TIER_FEE_TICKS,
      LIGHTER_PREMIUM_TAKER_FEE_TICKS -
        LIGHTER_METAMASK_TIER_FEES.metamask_vip.takerFeeTicks,
    ),
  },
} as const;

/**
 * Integrators a client may have approved at once
 * (https://docs.lighter.xyz/developers/integration-guides/partner-attribution).
 */
export const LIGHTER_MAX_APPROVED_INTEGRATORS = 4;

/**
 * How long an `ApproveIntegrator` approval the provider submits lasts.
 * Deliberately long: a lapse would need a fresh user `personal_sign`
 * before discounted fees can resume, so the approval runs to the
 * venue's maximum horizon (2^48 − 1 ms) without approaching it.
 */
export const LIGHTER_INTEGRATOR_APPROVAL_EXPIRY_MS =
  10 * 365 * 24 * 60 * 60 * 1000;

/**
 * Margin the approval's expiry must clear at signing time. The venue
 * checks the approval when the ORDER is accepted, not when it fills, so
 * this only guards against signing a fee at the exact expiry boundary.
 */
export const LIGHTER_INTEGRATOR_APPROVAL_MARGIN_MS = 60_000;

/**
 * TTL for the cached `systemConfig` read that carries the platform's
 * integrator fee caps. Stable venue configuration; a long cache keeps
 * order placement free of an extra read.
 */
export const LIGHTER_SYSTEM_CONFIG_TTL_MS = 60 * 60 * 1000;

/**
 * Venue API error codes around integrator attribution
 * (https://docs.lighter.xyz/developers/reference/data-structures-constants-and-errors).
 * `21159` (self-trade modes with non-zero fees) cannot occur here: this
 * provider never sets self-trade attributes.
 */
export const LIGHTER_API_ERROR_MAX_APPROVED_INTEGRATORS = 21145;
export const LIGHTER_API_ERROR_INTEGRATOR_NOT_APPROVED = 21149;
export const LIGHTER_API_ERROR_INTEGRATOR_FEE_EXCEEDS_APPROVED = 21150;
export const LIGHTER_API_ERROR_INTEGRATOR_ACCOUNT_TYPE_INVALID = 21151;
export const LIGHTER_API_ERROR_INTEGRATOR_FEE_EXCEEDS_SYSTEM = 21152;
export const LIGHTER_API_ERROR_INTEGRATOR_FREE_TIER = 21520;
/**
 * The venue refuses an order from a MetaMask-tier account that does not
 * carry its integrator with at least the tier's minimum fees — there is no
 * integrator-less order from such an account.
 */
export const LIGHTER_API_ERROR_TIER_REQUIRES_INTEGRATOR = 62012;

/**
 * How many orders one account's integrator-fee placement record retains,
 * newest last. The record exists so a native edit re-signs the SAME
 * attribution the order was created with; the venue's order rows do not
 * expose integrator fields, so once an entry is evicted an edit of that
 * order falls back to the fee-free signature the venue itself would apply.
 */
export const LIGHTER_INTEGRATOR_FEE_RECORD_LIMIT = 64;

/**
 * One order's integrator attribution, as recorded at placement so a later
 * native edit re-signs the SAME attribution. Fee ticks may be zero: a side
 * the resolver waived (or floored to nothing) still carries the collector
 * attribution the order was signed with.
 */
export type LighterIntegratorFeeEntry = {
  /** The order's client identity. */
  clientOrderIndex: string;
  integratorAccountIndex: number;
  takerFeeTicks: number;
  makerFeeTicks: number;
};

/**
 * Validate a parsed integrator-fee placement record's entry.
 *
 * @param value - The parsed entry.
 * @returns Whether the entry is well-formed.
 */
export function isLighterIntegratorFeeEntry(
  value: unknown,
): value is LighterIntegratorFeeEntry {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.clientOrderIndex === 'string' &&
    /^\d+$/u.test(entry.clientOrderIndex) &&
    Number.isSafeInteger(entry.integratorAccountIndex) &&
    (entry.integratorAccountIndex as number) > 0 &&
    Number.isSafeInteger(entry.takerFeeTicks) &&
    (entry.takerFeeTicks as number) >= 0 &&
    Number.isSafeInteger(entry.makerFeeTicks) &&
    (entry.makerFeeTicks as number) >= 0
  );
}
