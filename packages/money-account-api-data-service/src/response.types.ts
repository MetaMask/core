import type { Infer } from '@metamask/superstruct';

import type {
  HistoryResponseStruct,
  InterestHistoryAvailabilityBlockStruct,
  InterestHistoryAvailabilityStruct,
  InterestHistoryBucketStruct,
  InterestHistoryGranularityStruct,
  InterestHistoryPerVaultStruct,
  InterestHistoryPeriodStatusStruct,
  InterestHistoryRangeKeyStruct,
  InterestHistoryRangeStruct,
  InterestHistoryRangeTotalsStruct,
  InterestHistoryResponseStruct,
  InterestHistorySourceWatermarkStruct,
  InterestResponseStruct,
  PositionResponseStruct,
  RateHistoryResponseStruct,
  VaultRateResponseStruct,
  VaultShareValuationsResponseStruct,
  VaultSummaryStruct,
  VaultsResponseStruct,
  VbaSiweChallengeResponseStruct,
  VbaSiweSessionResponseStruct,
  VbaTransfersResponseStruct,
} from './structs.js';

// All types in this file mirror the external Money Account API's snake_case
// JSON contract verbatim to maintain 1:1 parity with API responses.
/* eslint-disable @typescript-eslint/naming-convention */

/**
 * Data freshness indicator returned by all business endpoints.
 */
export type DataFreshness = 'live' | 'degraded';

/**
 * A single vault position within the positions response.
 */
export type VaultPosition = {
  chain_id: number;
  /** Stable vault identity within the environment, such as `standard` or `premium`. */
  vault_key: string;
  name: string;
  asset_symbol: string;
  /** Decimal exponent of the underlying asset. */
  asset_decimals: number;
  vault_address: string;
  shares_held: string;
  current_rate: string;
  current_value_assets: string;
  current_value_usd: string;
  cost_basis_assets: string;
  cost_basis_usd: string;
  realized_interest_usd: string;
  unrealised_interest_usd: string;
  lifetime_interest_usd: string;
  current_apy: string;
  /**
   * Realised money-weighted annual return.
   * `null` means the position has been invested for fewer than 28 days.
   */
  effective_apy: string | null;
};

/**
 * One underlying asset in the positions balance breakdown.
 */
export type AssetBalance = {
  asset_contract_address: string;
  asset_symbol: string;
  asset_decimals: number;
  /** Liquid wallet balance of this asset, in smallest units. */
  wallet_balance: string;
  /** Vault positions denominated in this asset, in smallest units. */
  vault_value: string;
  /** `wallet_balance` + `vault_value`, in smallest units of this asset. */
  total: string;
  /** USD value of `total`. */
  total_usd: string;
};

/**
 * Balance summary on the positions response.
 * `null` when the API's wallet-balance path is disabled or unavailable.
 *
 * `musd_balance`, `vmusd_value_in_musd`, and `total_balance` are mUSD-only.
 * Prefer `by_asset` and `total_balance_usd` for a multi-asset portfolio.
 */
export type PositionBalance = {
  musd_balance: string;
  vmusd_value_in_musd: string;
  total_balance: string;
  /** ISO-8601 timestamp of the last wallet mUSD observation, when provided. */
  musd_balance_updated_at?: string | null;
  by_asset: AssetBalance[];
  /** Total across every asset, normalised to USD. */
  total_balance_usd: string;
};

/**
 * Response from `GET /v1/positions/:address`.
 * Derived from {@link PositionResponseStruct} to ensure type/struct parity.
 */
export type PositionResponse = Infer<typeof PositionResponseStruct>;

/**
 * Response from `GET /v1/positions/:address/interest`.
 * Derived from {@link InterestResponseStruct} to ensure type/struct parity.
 */
export type InterestResponse = Infer<typeof InterestResponseStruct>;

/** Availability state for an interest-history value. */
export type InterestHistoryAvailability = Infer<
  typeof InterestHistoryAvailabilityStruct
>;

/** Availability state for earnings and USD pricing in an interest-history item. */
export type InterestHistoryAvailabilityBlock = Infer<
  typeof InterestHistoryAvailabilityBlockStruct
>;

/** Granularity of an interest-history range. */
export type InterestHistoryGranularity = Infer<
  typeof InterestHistoryGranularityStruct
>;

/** Period completeness state for an interest-history item. */
export type InterestHistoryPeriodStatus = Infer<
  typeof InterestHistoryPeriodStatusStruct
>;

/** Stable key identifying an interest-history range. */
export type InterestHistoryRangeKey = Infer<
  typeof InterestHistoryRangeKeyStruct
>;

/** Totals for an interest-history range. */
export type InterestHistoryRangeTotals = Infer<
  typeof InterestHistoryRangeTotalsStruct
>;

/** Source watermark for an interest-history response. */
export type InterestHistorySourceWatermark = Infer<
  typeof InterestHistorySourceWatermarkStruct
>;

/**
 * Reason that earnings or USD pricing is unavailable for an interest-history
 * item. Typed as a documented union of known values plus `string` so new
 * reasons added by the API do not require a client release.
 *
 * Known earnings reasons:
 *
 * - `insufficient_cash_flow_history`
 * - `cash_flow_replay_invariant_failed`
 * - `historical_accountant_rate_unavailable`
 * - `vault_accounting_not_finalized`
 * - `before_user_earnings_inception`
 *
 * Known USD-pricing reasons:
 *
 * - `historical_price_missing`
 * - `historical_price_stale`
 */
export type InterestHistoryUnavailableReason =
  | 'insufficient_cash_flow_history'
  | 'cash_flow_replay_invariant_failed'
  | 'historical_accountant_rate_unavailable'
  | 'vault_accounting_not_finalized'
  | 'before_user_earnings_inception'
  | 'historical_price_missing'
  | 'historical_price_stale'
  // eslint-disable-next-line @typescript-eslint/ban-types
  | (string & {});

/** Per-vault contribution to an interest-history bucket. */
export type InterestHistoryPerVault = Omit<
  Infer<typeof InterestHistoryPerVaultStruct>,
  'unavailable_reasons'
> & {
  unavailable_reasons: InterestHistoryUnavailableReason[];
};

/** One bucket in an interest-history range. */
export type InterestHistoryBucket = Omit<
  Infer<typeof InterestHistoryBucketStruct>,
  'unavailable_reasons' | 'by_vault'
> & {
  unavailable_reasons: InterestHistoryUnavailableReason[];
  by_vault: InterestHistoryPerVault[];
};

/** One range in an interest-history response. */
export type InterestHistoryRange = Omit<
  Infer<typeof InterestHistoryRangeStruct>,
  'unavailable_reasons' | 'buckets'
> & {
  unavailable_reasons: InterestHistoryUnavailableReason[];
  buckets: InterestHistoryBucket[];
};

/**
 * Response from `GET /v1/positions/:address/interest-history`.
 * Derived from {@link InterestHistoryResponseStruct} to ensure type/struct parity,
 * with `ranges` narrowed to the documented {@link InterestHistoryRange} shape so
 * `unavailable_reasons` surfaces the typed union.
 */
export type InterestHistoryResponse = Omit<
  Infer<typeof InterestHistoryResponseStruct>,
  'ranges'
> & {
  ranges: InterestHistoryRange[];
};

/**
 * Cash-flow type for the history endpoint.
 */
export type CashFlowType =
  | 'deposit'
  | 'withdraw'
  | 'transfer_in'
  | 'transfer_out';

/**
 * Cash-flow source label.
 */
export type CashFlowSource =
  | 'teller'
  | 'withdraw_queue'
  | 'atomic_queue'
  | 'erc20_transfer'
  | 'cross_chain';

/**
 * A single entry in the cash-flow history.
 */
export type CashFlowEntry = {
  type: CashFlowType;
  chain_id: number;
  vault_address: string;
  timestamp: string;
  block_number: number;
  log_index: number;
  tx_hash: string;
  assets_usd: string;
  assets_wei: string;
  shares_wei: string;
  rate: string;
  source: CashFlowSource;
};

/**
 * Response from `GET /v1/positions/:address/history`.
 * Derived from {@link HistoryResponseStruct} to ensure type/struct parity.
 */
export type HistoryResponse = Infer<typeof HistoryResponseStruct>;

/**
 * A single entry in the rate-history time series.
 */
export type RateHistoryEntry = {
  timestamp: string;
  block_number: number;
  rate: string;
  tx_hash: string;
};

/**
 * Response from `GET /v1/vaults/:address/rate-history`.
 * Derived from {@link RateHistoryResponseStruct} to ensure type/struct parity.
 */
export type RateHistoryResponse = Infer<typeof RateHistoryResponseStruct>;

/**
 * Response from `GET /v1/vaults/:address/rate`.
 * Derived from {@link VaultRateResponseStruct} to ensure type/struct parity.
 *
 * `rate` is the latest Accountant exchange rate as an 18-decimal string
 * (assets per share). `timestamp` is when that rate was indexed.
 */
export type VaultRateResponse = Infer<typeof VaultRateResponseStruct>;

/**
 * One vault in the vault catalog, including its current APY.
 */
export type VaultSummary = Infer<typeof VaultSummaryStruct>;

/**
 * Response from `GET /v1/vaults`.
 * Derived from {@link VaultsResponseStruct} to ensure type/struct parity.
 */
export type VaultsResponse = Infer<typeof VaultsResponseStruct>;

/**
 * One vault share movement in a past transaction, valued in the vault's
 * underlying asset at that block.
 */
export type VaultShareValuation = {
  vault_address: string;
  vault_key: string;
  asset_symbol: string | null;
  asset_decimals: number;
  type: string;
  log_index: number | null;
  block_number: number | null;
  timestamp: string | null;
  shares_wei: string | null;
  assets_wei: string;
  rate: string | null;
  source: string;
};

/**
 * Valuations for one requested transaction hash. `found` is false when no
 * vault cash flow for the user is indexed for the transaction.
 */
export type VaultShareValuationResult = {
  tx_hash: string;
  found: boolean;
  valuations: VaultShareValuation[];
};

/**
 * Response from `GET /v1/positions/:address/vault-share-valuations`.
 * Derived from {@link VaultShareValuationsResponseStruct} to ensure
 * type/struct parity.
 */
export type VaultShareValuationsResponse = Infer<
  typeof VaultShareValuationsResponseStruct
>;

/** Response from the SIWE challenge endpoint. */
export type VbaSiweChallengeResponse = Infer<
  typeof VbaSiweChallengeResponseStruct
>;

/** Response from the SIWE session verification endpoint. */
export type VbaSiweSessionResponse = Infer<typeof VbaSiweSessionResponseStruct>;

/** One current VBA transfer returned for the authenticated wallet. */
export type VbaTransfer = VbaTransfersResponse['transfers'][number];

/** Response from `GET /v1/vba/transfers`. */
export type VbaTransfersResponse = Infer<typeof VbaTransfersResponseStruct>;
