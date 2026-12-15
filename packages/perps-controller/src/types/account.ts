import type { CaipAccountId } from '@metamask/utils';

import type { PerpsAccountTier } from '../utils/lighterAccountTier.js';
import type { ExchangeAccountStatus } from './exchangeAccountStatus.js';
import type { PerpsProviderType } from './provider.js';

/**
 * Provider-agnostic cross-margin summary, in USD decimal strings. Clients
 * derive account ratio, account leverage and cross margin usage from it.
 *
 * HL: crossMarginSummary + crossMaintenanceMarginUsed, summed across DEXs.
 * Lighter: the bound account's cross positions; accountValue is the total
 * balance less isolated positions' unrealized PnL.
 */
export type CrossMarginSummary = {
  accountValue: string;
  maintenanceMargin: string;
  marginUsed: string;
  notional: string;
};

// Using 'type' instead of 'interface' for BaseController Json compatibility
export type AccountState = {
  /** Registration of this wallet on this venue, when reported. */
  exchangeAccountStatus?: ExchangeAccountStatus;
  /**
   * Venue account mode when confirmed by the current account stream or read
   * (Hyperliquid `userAbstraction`). Pass it to `calculateAccountSummary`.
   */
  accountMode?: string;
  /**
   * Account tier the venue reports for this account, when this client read
   * and classified it (Lighter: the authenticated `accountLimits` read).
   * Absent when the provider has no tier concept or the tier read is still
   * undetermined; `'unknown'` is a determined answer — the venue reported a
   * tier this client does not map.
   */
  accountTier?: PerpsAccountTier;
  /**
   * Total USD equity on this venue — collateral + unrealized PnL. Live MTM.
   * HL Unified / Portfolio Margin: spot USDC total
   * HL Standard: marginSummary.accountValue + spot(USDC) − spot.hold
   */
  totalBalance: string;
  /**
   * Max USD that can immediately collateralize a new position on this venue,
   * with no internal transfer required.
   * HL Unified / Portfolio Margin: spot USDC total − hold
   * HL Standard: withdrawable
   */
  spendableBalance: string;
  /**
   * Max USD that can leave this venue to the user's external wallet.
   * UI reads this value without branching on provider; the provider
   * contract guarantees HL's own abstraction (Unified) or the direct
   * perps-clearinghouse (Standard) is what actually settles the
   * withdraw — no client-side spot→perps sweep is performed.
   * HL Unified / Portfolio Margin: spot USDC total − hold (HL withdraw3 draws from the unified ledger server-side)
   * HL Standard: withdrawable (perps-clearinghouse only; spot is a separate ledger)
   */
  withdrawableBalance: string;
  marginUsed: string;
  unrealizedPnl: string;
  returnOnEquity: string;
  /**
   * Cross-margin account summary. Absent when the provider does not report
   * one for this read.
   */
  crossMarginSummary?: CrossMarginSummary;
  /**
   * Sub-accounts (Hyperliquid DEX names; `''` is the main DEX) whose state is
   * unavailable: the read failed, or on the live stream it has not arrived.
   * The totals exclude them, so the state is partial while this is present.
   */
  unavailableSubAccounts?: string[];
  /**
   * Spot USDC this venue counts as cross collateral, as a decimal string.
   * Pass it to `calculateAccountSummary` as `spotCollateral`.
   *
   * Absent while the spot state or the abstraction mode is still unknown.
   * `calculateAccountSummary` then leaves `accountRatio` and
   * `crossMarginUsage` undefined.
   *
   * `'0'` when spot is not collateral: Hyperliquid Standard (`disabled` /
   * `default`), and venues with no separate spot ledger (Lighter).
   *
   * Free spot USDC (`max(0, total − hold)`, USDC only) for Hyperliquid
   * Unified and portfolio margin.
   */
  spotCollateral?: string;
  /**
   * Per-sub-account balance breakdown (protocol-specific, optional)
   * Maps sub-account identifier to its balance details.
   *
   * Protocol examples:
   * - HyperLiquid HIP-3: '' or 'main' (main DEX), 'xyz' (HIP-3 builder DEX)
   * - dYdX: Sub-account numbers (e.g., '0', '1', '2')
   * - Other protocols: Vault IDs, pool IDs, margin account IDs, etc.
   *
   * Key: Sub-account identifier (protocol-specific string)
   * Value: Balance details for that sub-account
   */
  subAccountBreakdown?: Record<
    string,
    {
      spendableBalance: string;
      withdrawableBalance: string;
      totalBalance: string;
    }
  >;
  /**
   * Per-venue account states, keyed by provider id. Present only when the
   * state was produced by the aggregated provider; direct-provider results
   * omit it. Venue-local detail (`crossMarginSummary`,
   * `subAccountBreakdown`) stays inside each entry — the top-level totals are
   * venue-neutral and never carry venue-local collateral detail.
   */
  providerStates?: Partial<
    Record<PerpsProviderType, PerpsProviderAccountStateEntry>
  >;
  /**
   * Completeness of the top-level totals across every enabled venue.
   * Present only when the state was produced by the aggregated provider.
   */
  aggregate?: AccountAggregateMetadata;
  providerId?: PerpsProviderType; // Multi-provider: which provider this account state is from (injected by aggregator)
};

/**
 * One venue's account data inside an aggregated {@link AccountState}.
 *
 * A failed read, invalid balance snapshot, or `null` after a venue has reported
 * a snapshot is `unavailable` — never a zero balance. Before its first snapshot,
 * a stream venue is `pending`, even if it emits `null`: no verdict about its
 * balances, so its persisted entry is retained. A confirmed zero or nonexistent
 * venue account is an `available` entry whose balances are zero.
 */
export type PerpsProviderAccountStateEntry =
  | {
      status: 'available';
      /** The venue's own account snapshot, attributed to its provider. */
      state: AccountState;
      providerId: PerpsProviderType;
    }
  | {
      status: 'unavailable';
      /** The venue read failed; its balances contribute nothing to totals. */
      error?: string;
      providerId: PerpsProviderType;
    }
  | {
      status: 'pending';
      /** The venue has not reported on this stream yet; no verdict.
       * Stream-only: the read path always awaits every venue. */
      providerId: PerpsProviderType;
    };

/**
 * Completeness metadata for an aggregated account read or stream update.
 *
 * `status: 'partial'` means the top-level totals are subtotals over
 * `availableProviders` only: at least one enabled venue contributed no data.
 * Consumers must not present partial totals as the user's complete portfolio
 * value. With no metadata at all (absent `aggregate`), the state came from a
 * single venue or a legacy producer and has no incompleteness claim.
 */
export type AccountAggregateMetadata = {
  status: 'complete' | 'partial';
  availableProviders: PerpsProviderType[];
  unavailableProviders: PerpsProviderType[];
  /** Stream updates only: venues that have not reported yet. They make the
   * totals partial, but unlike `unavailableProviders` there is no verdict
   * about their balances. */
  pendingProviders?: PerpsProviderType[];
};

export type GetAccountStateParams = {
  /**
   * Defaults to the selected account. Providers that cannot query another
   * wallet reject unsupported scopes rather than returning the selected
   * wallet's balance, even when `throwOnUnavailable` is false.
   */
  accountId?: CaipAccountId;
  source?: string; // Optional: source of the call for tracing (e.g., 'health_check', 'initial_connection')
  standalone?: boolean; // Optional: lightweight mode - skip full initialization, use standalone HTTP client (no wallet/WebSocket needed)
  /** Required for standalone reads. Unsupported wallet scopes reject as above. */
  userAddress?: string;
  /**
   * Hyperliquid rejects the account read when any DEX or spot clearinghouse
   * read fails. Without this option it can return partial DEX totals.
   * Lighter rejects failed balance reads with or without this option.
   * Ordinary Lighter read failures throw `ACCOUNT_STATE_FAILED` with a cause.
   * Malformed payloads and capability errors propagate. Superseded sessions
   * throw `PROVIDER_LIFECYCLE_STALE`. A confirmed absent Lighter account reads
   * empty. An unavailable cross-margin summary does not invalidate balances.
   */
  throwOnUnavailable?: boolean;
};

/**
 * Parameters for the controller's `getAccountState` read: the venue-local
 * read options plus an optional explicit route. The route is consumed by the
 * controller and never reaches a provider.
 */
export type ControllerGetAccountStateParams = GetAccountStateParams & {
  /**
   * Read this registered venue instead of the active provider. The result is
   * the venue's ordinary account state as a plain result: the active account
   * snapshot and the home error state are left untouched. An explicit route
   * selects the venue, preserving standalone and wallet-scope options. Unsupported
   * scopes reject. Changes to the action context reject with `PROVIDER_LIFECYCLE_STALE`.
   * A routed read needs an initialized controller — a
   * cold controller rejects with `CLIENT_NOT_INITIALIZED` without reporting
   * it to home state. Rejects with `PROVIDER_NOT_FOUND` when the ID is not a
   * supported venue or is not registered on the ready registry. Omit it to
   * read the active provider as before.
   */
  providerId?: PerpsProviderType;
};

/**
 * A provider-owned reason that the selected account cannot submit Perps
 * actions through a route.
 */
export type PerpsAccountUnsupportedReason = 'multi_sig_account';

/**
 * Whether the selected account can submit Perps actions through a provider.
 */
export type PerpsAccountSupport =
  | { isSupported: true }
  | {
      isSupported: false;
      reason: PerpsAccountUnsupportedReason;
    };

/**
 * Selects the provider route whose account support should be checked.
 */
export type GetAccountSupportParams = {
  providerId?: PerpsProviderType;
};

/** Selects the venue and optional account address whose registration should be checked. */
export type GetExchangeAccountStatusParams = {
  /** Account address to check; defaults to the active session account. */
  address?: string;
  providerId: PerpsProviderType;
};
