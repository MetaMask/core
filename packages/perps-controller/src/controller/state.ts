import type { StateMetadata } from '@metamask/base-controller';
import type { Json } from '@metamask/type-utils';

import { VISIBLE_CANDLE_COUNT_CONFIG } from '../constants/chartConfig.js';
import {
  DEFAULT_ORDER_BOOK_PREFERENCES,
  DEFAULT_PERPS_MODE,
  DEFAULT_PRO_LAYOUT_PREFERENCES,
  DEFAULT_SELECTED_ORDER_TYPE,
  MARKET_SORTING_CONFIG,
} from '../constants/perpsConfig.js';
import type {
  OrderBookPreferences,
  PerpsMode,
  ProLayoutPreferences,
  SortOptionId,
} from '../constants/perpsConfig.js';
import type {
  AccountState,
  ExchangeAccountStatusState,
  Order,
  OrderType,
  PerpsAccess,
  PerpsActiveProviderMode,
  PerpsMarketData,
  PerpsProviderTradeConfigurations,
  PerpsProviderType,
  Position,
  SortDirection,
} from '../types/index.js';
import type {
  LastTransactionResult,
  TransactionStatus,
} from '../types/transactionTypes.js';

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

/**
 * Initialization state enum for state machine tracking
 */
export enum InitializationState {
  Uninitialized = 'uninitialized',
  Initializing = 'initializing',
  Initialized = 'initialized',
  Failed = 'failed',
}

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
export const metadata: StateMetadata<PerpsControllerState> = {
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
