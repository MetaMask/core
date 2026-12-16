import type { OrderType } from './perps-types.js';
import type { PerpsProviderType } from './provider.js';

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
