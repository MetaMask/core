/**
 * Lighter account classification.
 *
 * Two independent venue dimensions live here:
 *
 * - The account KIND (`account_type` on the account endpoints): whether the
 *   row is a regular trading account or one of the venue's pooled accounts.
 *   Regular accounts, fee collectors and builder accounts all report kind 0;
 *   public pools report 1, staking pools 2 and the Lighter Liquidity Provider
 *   pool 3 (verified on mainnet: pool 281474976710654 is the LLP).
 * - The account TIER: the fee/latency class of a regular account. The venue
 *   reports it only on `GET /api/v1/accountLimits` (`user_tier`,
 *   `user_tier_name`, authenticated), not on the account endpoints — the
 *   public `account_type` field never carries it.
 */

/**
 * The tier an account trades under, as MetaMask classifies it, on any venue
 * that reports one. Venue-specific values live alongside the neutral name
 * until more venues report tiers; Lighter's values are the Lighter alias
 * below.
 *
 * `'unknown'` is a determined answer: the venue reported a tier name this
 * client does not map. A tier this client could not READ at all is reported
 * as absent instead (see `AccountState.accountTier`).
 */
export type PerpsAccountTier =
  | 'standard'
  | 'plus'
  | 'premium'
  | 'metamask_base'
  | 'metamask_vip'
  | 'unknown';

/** `PerpsAccountTier` values as Lighter reports them. */
export type LighterAccountTier = PerpsAccountTier;

/**
 * Tier identifiers Lighter reports, keyed to the MetaMask tier vocabulary.
 * The venue writes the same tier two ways: the compact `user_tier` code
 * (`std`) and the human `user_tier_name` (`standard`), which
 * `/api/v1/feeTiers` also lists (`plus`, `premium`, and `premium_1`..
 * `premium_7`, the staked-LIT premium levels, sharing the premium label
 * here). `metamask` is the tier value the venue uses for the MetaMask Base
 * tier — the same value `changeAccountTier` accepts as `new_tier`.
 *
 * TODO: The identifier Lighter reports for the private MetaMask VIP tier is
 * not confirmed yet — it is absent from `feeTiers` because the tier is
 * private. Add its value here as a one-line entry once captured; an
 * unmapped name classifies as `'unknown'` in the meantime and never blocks
 * the account.
 */
const LIGHTER_TIER_NAMES: Readonly<Record<string, PerpsAccountTier>> = {
  std: 'standard',
  standard: 'standard',
  plus: 'plus',
  premium: 'premium',
  premium_1: 'premium',
  premium_2: 'premium',
  premium_3: 'premium',
  premium_4: 'premium',
  premium_5: 'premium',
  premium_6: 'premium',
  premium_7: 'premium',
  metamask: 'metamask_base',
};

/**
 * The `new_tier` value Lighter's `changeAccountTier` endpoint expects, keyed
 * by the internal tier this client may request. Only tiers with a
 * venue-confirmed API value are listed: a tier without an entry must never
 * be requested, because the endpoint also moves accounts DOWN and an
 * unconfirmed value could downgrade the account instead of upgrading it.
 */
const LIGHTER_CHANGE_ACCOUNT_TIER_VALUES: Readonly<
  Partial<Record<PerpsAccountTier, string>>
> = {
  // The venue's API value for the MetaMask Base tier is exactly `metamask`.
  metamask_base: 'metamask',
};

/**
 * The `new_tier` value Lighter's `changeAccountTier` endpoint expects for an
 * internal tier.
 *
 * @param tier - The internal tier a caller wants the account moved to.
 * @returns The venue's API value, or undefined when this client has no
 * confirmed API value for the tier and must not request it.
 */
export function getLighterChangeAccountTierValue(
  tier: PerpsAccountTier,
): string | undefined {
  return LIGHTER_CHANGE_ACCOUNT_TIER_VALUES[tier];
}

/**
 * Classify a venue-reported tier name.
 *
 * The name is matched case-insensitively and trimmed: the tier label is
 * display data, and a casing drift on the venue's side must degrade to
 * `'unknown'`, not crash the read.
 *
 * @param tierName - The `user_tier_name` (or compact `user_tier` code) from
 * `accountLimits`, when the venue reported one.
 * @returns The MetaMask tier classification; `'unknown'` for a name this
 * client does not map (including the private MetaMask tiers until their
 * names are confirmed).
 */
export function getLighterAccountTier(
  tierName: string | undefined,
): PerpsAccountTier {
  if (typeof tierName !== 'string') {
    return 'unknown';
  }
  return LIGHTER_TIER_NAMES[tierName.trim().toLowerCase()] ?? 'unknown';
}

/** Lighter account kinds, the venue's `account_type` field. */
export const LIGHTER_ACCOUNT_KIND = {
  /** A regular trading account (any tier), including builders and fee collectors. */
  regular: 0,
  /** A public pool: other users deposit for shares; the operator trades it. */
  publicPool: 1,
  /** A staking pool. */
  stakingPool: 2,
  /** The Lighter Liquidity Provider pool. */
  llpPool: 3,
} as const;

/**
 * Whether an account row is a regular trading account MetaMask can act for.
 *
 * Pool accounts (public, staking, LLP) hold other users' funds and trade
 * under the operator's authority; they must never be treated as the wallet's
 * own account. Unknown kinds are refused the same way: acting on an account
 * class this client does not understand is not a choice the client makes.
 *
 * @param accountType - The venue's `account_type` field.
 * @returns Whether the kind is a regular trading account.
 */
export function isLighterTradingAccountKind(
  accountType: number | undefined,
): boolean {
  return accountType === LIGHTER_ACCOUNT_KIND.regular;
}
