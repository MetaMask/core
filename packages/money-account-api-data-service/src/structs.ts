import {
  array,
  boolean,
  define,
  enums,
  literal,
  nullable,
  number,
  optional,
  string,
  type,
  union,
} from '@metamask/superstruct';
import type { Struct } from '@metamask/superstruct';

// Every schema here uses `type()` rather than `object()` so that fields the
// Money Account API adds later pass validation instead of throwing. Additive
// backend changes should not be breaking changes for clients.

const DataFreshnessStruct = enums(['live', 'degraded']);

const VaultPositionStruct = type({
  chain_id: number(),
  vault_key: string(),
  name: string(),
  asset_symbol: string(),
  asset_decimals: number(),
  vault_address: string(),
  shares_held: string(),
  current_rate: string(),
  current_value_assets: string(),
  current_value_usd: string(),
  cost_basis_assets: string(),
  cost_basis_usd: string(),
  realized_interest_usd: string(),
  unrealised_interest_usd: string(),
  lifetime_interest_usd: string(),
  current_apy: string(),
  // `null` means the position has been invested for fewer than 28 days.
  effective_apy: nullable(string()),
});

/**
 * One underlying asset in the positions balance breakdown.
 */
const AssetBalanceStruct = type({
  asset_contract_address: string(),
  asset_symbol: string(),
  asset_decimals: number(),
  wallet_balance: string(),
  vault_value: string(),
  total: string(),
  total_usd: string(),
});

/**
 * Wallet + vault balance summary on the positions response.
 * `null` when the API's wallet-balance path is disabled or unavailable.
 *
 * `musd_balance`, `vmusd_value_in_musd`, and `total_balance` are mUSD-only
 * and deprecated on the API in favor of `by_asset` and `total_balance_usd`.
 */
const PositionBalanceStruct = type({
  musd_balance: string(),
  vmusd_value_in_musd: string(),
  total_balance: string(),
  // Additive — older API builds omit this field.
  musd_balance_updated_at: optional(nullable(string())),
  by_asset: array(AssetBalanceStruct),
  total_balance_usd: string(),
});

export const PositionResponseStruct = type({
  address: string(),
  as_of_block: number(),
  as_of_timestamp: string(),
  data_freshness: DataFreshnessStruct,
  indexer_lag_seconds: number(),
  // Optional for backwards compatibility with responses that omit the field;
  // when present, may be `null` if the API balance flag is off.
  balance: optional(nullable(PositionBalanceStruct)),
  positions: array(VaultPositionStruct),
});

export const InterestResponseStruct = type({
  address: string(),
  vault_address: string(),
  window: string(),
  window_start: string(),
  window_end: string(),
  interest_earned_assets: string(),
  interest_earned_usd: string(),
  method: string(),
  as_of_block: number(),
  as_of_timestamp: string(),
  data_freshness: DataFreshnessStruct,
  indexer_lag_seconds: number(),
});

export const InterestHistoryRangeKeyStruct = enums([
  '7d',
  '30d',
  '90d',
  '180d',
  '365d',
]);

export const InterestHistoryGranularityStruct = enums(['day', 'week', 'month']);

export const InterestHistoryPeriodStatusStruct = enums([
  'complete',
  'partial',
  'not_applicable',
]);

export const InterestHistoryAvailabilityStruct = enums([
  'available',
  'unavailable',
  'not_applicable',
]);

// Plain string so new reasons added by the API do not require a client
// release. Known values are documented on the TypeScript response type.
export const InterestHistoryUnavailableReasonStruct = string();

export const InterestHistoryAvailabilityBlockStruct = type({
  earnings: InterestHistoryAvailabilityStruct,
  usd_pricing: InterestHistoryAvailabilityStruct,
});

export const InterestHistoryPerVaultStruct = type({
  vault_key: string(),
  vault_address: string(),
  period_status: InterestHistoryPeriodStatusStruct,
  availability: InterestHistoryAvailabilityBlockStruct,
  unavailable_reasons: array(InterestHistoryUnavailableReasonStruct),
  interest_earned_musd_assets: nullable(string()),
  interest_earned_usd: nullable(string()),
});

export const InterestHistoryBucketStruct = type({
  start: string(),
  end: string(),
  period_status: InterestHistoryPeriodStatusStruct,
  availability: InterestHistoryAvailabilityBlockStruct,
  unavailable_reasons: array(InterestHistoryUnavailableReasonStruct),
  interest_earned_musd_assets: nullable(string()),
  interest_earned_usd: nullable(string()),
  musd_price_usd: nullable(string()),
  price_as_of: nullable(string()),
  price_source: nullable(enums(['metamask_price_api'])),
  by_vault: array(InterestHistoryPerVaultStruct),
});

export const InterestHistoryRangeTotalsStruct = type({
  interest_earned_musd_assets: nullable(string()),
  interest_earned_usd: nullable(string()),
});

export const InterestHistoryRangeStruct = type({
  range: InterestHistoryRangeKeyStruct,
  granularity: InterestHistoryGranularityStruct,
  range_start: string(),
  range_end: string(),
  period_status: InterestHistoryPeriodStatusStruct,
  availability: InterestHistoryAvailabilityBlockStruct,
  unavailable_reasons: array(InterestHistoryUnavailableReasonStruct),
  totals: InterestHistoryRangeTotalsStruct,
  buckets: array(InterestHistoryBucketStruct),
});

export const InterestHistorySourceWatermarkStruct = type({
  vault_accounting: type({
    block_number: string(),
    block_timestamp: string(),
  }),
});

export const InterestHistoryResponseStruct = type({
  address: string(),
  chain_id: number(),
  bucket_timezone: enums(['UTC']),
  updated_through: string(),
  source_watermark: InterestHistorySourceWatermarkStruct,
  method: enums(['nav_difference']),
  denomination: type({
    asset: enums(['mUSD']),
    decimals: number(),
  }),
  ranges: array(InterestHistoryRangeStruct),
});

const CashFlowEntryStruct = type({
  type: enums(['deposit', 'withdraw', 'transfer_in', 'transfer_out']),
  chain_id: number(),
  vault_address: string(),
  timestamp: string(),
  block_number: number(),
  log_index: number(),
  tx_hash: string(),
  assets_usd: string(),
  assets_wei: string(),
  shares_wei: string(),
  rate: string(),
  source: enums([
    'teller',
    'withdraw_queue',
    'atomic_queue',
    'erc20_transfer',
    'cross_chain',
  ]),
});

export const HistoryResponseStruct = type({
  address: string(),
  cash_flows: array(CashFlowEntryStruct),
  next_cursor: nullable(string()),
  has_more: boolean(),
  as_of_block: number(),
  as_of_timestamp: string(),
  data_freshness: DataFreshnessStruct,
  indexer_lag_seconds: number(),
});

const RateHistoryEntryStruct = type({
  timestamp: string(),
  block_number: number(),
  rate: string(),
  tx_hash: string(),
});

export const RateHistoryResponseStruct = type({
  vault_address: string(),
  chain_id: number(),
  range_start: string(),
  range_end: string(),
  rates: array(RateHistoryEntryStruct),
  as_of_block: number(),
  as_of_timestamp: string(),
  data_freshness: DataFreshnessStruct,
  indexer_lag_seconds: number(),
});

export const VaultRateResponseStruct = type({
  vault_address: string(),
  chain_id: number(),
  rate: string(),
  timestamp: string(),
  as_of_block: number(),
  as_of_timestamp: string(),
  data_freshness: DataFreshnessStruct,
  indexer_lag_seconds: number(),
});

// Known values stay available for completion without closing the set of keys.
// eslint-disable-next-line @typescript-eslint/ban-types
type OpenString<Known extends string> = Known | (string & {});

const openString = <Known extends string>(
  name: string,
): Struct<OpenString<Known>, null> =>
  define<OpenString<Known>>(name, (value) => typeof value === 'string');

const VaultCompositionComponentKeyStruct = openString<
  | 'direct_idle_musd'
  | 'direct_idle_usdc'
  | 'aave_v3_musd'
  | 'morpho_v2_musd'
  | 'morpho_v2_usdc'
>('vault composition component key');

const VaultCompositionProtocolKeyStruct = openString<
  'liquidity_buffer' | 'aave_v3' | 'morpho_v2'
>('vault composition protocol key');

const VaultCompositionParentComponentKeyStruct = openString<
  'morpho_v2_musd' | 'morpho_v2_usdc'
>('vault composition parent component key');

const VaultCompositionVaultKeyStruct = openString<'standard' | 'premium'>(
  'vault composition vault key',
);

const VaultCompositionAssetIdentityStruct = type({
  asset_symbol: string(),
  asset_id: string(),
});

const VaultCompositionSourceLinkStruct = type({
  kind: enums(['contract', 'market']),
  label: string(),
  url: string(),
});

const VaultCompositionPriceStruct = type({
  ...VaultCompositionAssetIdentityStruct.schema,
  price_usd: string(),
  price_as_of: string(),
  source: string(),
  read_at: string(),
});

const VaultCompositionComponentStruct = type({
  component_key: VaultCompositionComponentKeyStruct,
  label: string(),
  protocol: VaultCompositionProtocolKeyStruct,
  assets: array(
    type({
      ...VaultCompositionAssetIdentityStruct.schema,
      amount: string(),
      value_usd: string(),
    }),
  ),
  position_asset: VaultCompositionAssetIdentityStruct,
  allocation_value_usd: string(),
  allocation_fraction: string(),
  organic_supply_apy: string(),
  incentive_apr: nullable(string()),
  estimated_total_annual_rate: nullable(string()),
  weighted_organic_apy_contribution: string(),
  weighted_incentive_apr_contribution: nullable(string()),
  campaign_ends_at: nullable(string()),
  source_links: array(VaultCompositionSourceLinkStruct),
});

const VaultCompositionProtocolStruct = type({
  protocol_key: VaultCompositionProtocolKeyStruct,
  allocation_value_usd: string(),
  allocation_fraction: string(),
  organic_supply_apy: string(),
  incentive_apr: nullable(string()),
  estimated_total_annual_rate: nullable(string()),
});

const VaultCompositionMarketStruct = type({
  row_kind: openString<'morpho_market' | 'parent_idle'>(
    'vault composition market row kind',
  ),
  market_key: string(),
  parent_component_key: VaultCompositionParentComponentKeyStruct,
  label: string(),
  collateral_symbol: nullable(string()),
  collateral_asset_id: nullable(string()),
  loan_symbol: string(),
  loan_asset_id: string(),
  lltv: nullable(string()),
  maturity: nullable(string()),
  allocation_assets: string(),
  allocation_value_usd: string(),
  allocation_fraction_of_parent: string(),
  allocation_fraction_of_vault: string(),
  organic_supply_apy: string(),
  weighted_organic_apy_contribution: string(),
  market_url: nullable(string()),
  source_links: array(VaultCompositionSourceLinkStruct),
});

const VaultCompositionReconciliationStruct = type({
  allocation_delta_usd: string(),
  accountant_implied_aum_usd: string(),
  accountant_aum_delta_usd: string(),
  accountant_aum_delta_fraction: string(),
  weighted_gross_organic_apy: string(),
  weighted_incentive_apr: nullable(string()),
  warning: nullable(string()),
});

const VaultCompositionYieldBreakdownUnavailableReasonStruct = openString<
  | 'missing_boundary_rate'
  | 'insufficient_snapshots'
  | 'non_positive_headline'
  | 'breakdown_error'
>('vault composition yield breakdown unavailable reason');

export const VaultCompositionYieldBreakdownStruct = union([
  type({
    status: literal('available'),
    unavailable_reason: literal(null),
    window_start: string(),
    window_end: string(),
    headline_net_rate: string(),
    organic_net_rate: string(),
    incentives_residual_rate: string(),
    organic_snapshots_in_window: number(),
  }),
  type({
    status: literal('unavailable'),
    unavailable_reason: VaultCompositionYieldBreakdownUnavailableReasonStruct,
    window_start: literal(null),
    window_end: literal(null),
    headline_net_rate: literal(null),
    organic_net_rate: literal(null),
    incentives_residual_rate: literal(null),
    organic_snapshots_in_window: number(),
  }),
]);

export const VaultCompositionResponseStruct = type({
  chain_id: number(),
  vault_address: string(),
  vault_key: VaultCompositionVaultKeyStruct,
  boundary_at: string(),
  as_of_block: number(),
  as_of_timestamp: string(),
  snapshot_id: string(),
  snapshot_published_at: string(),
  incentive_data_status: enums(['available', 'unavailable']),
  incentives_fetched_at: nullable(string()),
  incentive_unavailable_reason: nullable(string()),
  data_freshness: DataFreshnessStruct,
  snapshot_lag_seconds: number(),
  stale_reason: nullable(string()),
  nav_usd: string(),
  fees: type({
    platform_fee_bps: number(),
    performance_fee_bps: number(),
  }),
  prices: array(VaultCompositionPriceStruct),
  components: array(VaultCompositionComponentStruct),
  protocols: array(VaultCompositionProtocolStruct),
  markets: array(VaultCompositionMarketStruct),
  reconciliation: VaultCompositionReconciliationStruct,
  yield_breakdown: VaultCompositionYieldBreakdownStruct,
});

const ApyDirectionStruct = enums(['increase', 'decrease', 'unchanged']);

const ApyHistoryDailyApyStruct = union([
  type({
    boundary_at: string(),
    status: literal('available'),
    apy: string(),
    unavailable_reason: literal(null),
  }),
  type({
    boundary_at: string(),
    status: literal('unavailable'),
    apy: literal(null),
    unavailable_reason: string(),
  }),
]);

const apyHistoryPeriodTimestamps = {
  start_timestamp: string(),
  end_timestamp: string(),
  previous_start_timestamp: string(),
  previous_end_timestamp: string(),
};

const ApyHistoryPeriodStruct = union([
  type({
    ...apyHistoryPeriodTimestamps,
    status: literal('available'),
    average_apy: string(),
    realized_period_apy: string(),
    previous_average_apy: nullable(string()),
    absolute_change: nullable(string()),
    relative_change: nullable(string()),
    direction: nullable(ApyDirectionStruct),
    unavailable_reason: literal(null),
  }),
  type({
    ...apyHistoryPeriodTimestamps,
    status: literal('unavailable'),
    average_apy: literal(null),
    realized_period_apy: literal(null),
    previous_average_apy: literal(null),
    absolute_change: literal(null),
    relative_change: literal(null),
    direction: literal(null),
    unavailable_reason: string(),
  }),
]);

const ApyHistoryPeriodsStruct = type({
  '7d': ApyHistoryPeriodStruct,
  '30d': ApyHistoryPeriodStruct,
  '90d': ApyHistoryPeriodStruct,
  '180d': ApyHistoryPeriodStruct,
});

const ApyHistoryVaultStruct = type({
  vault_key: string(),
  vault_address: string(),
  daily_apy: array(ApyHistoryDailyApyStruct),
  periods: ApyHistoryPeriodsStruct,
});

export const ApyHistoryResponseStruct = type({
  chain_id: number(),
  vaults: array(ApyHistoryVaultStruct),
});

export const VaultSummaryStruct = type({
  chain_id: number(),
  vault_address: string(),
  vault_key: string(),
  name: string(),
  asset_symbol: string(),
  asset_decimals: number(),
  asset_contract_address: string(),
  current_apy: string(),
  as_of_block: number(),
  as_of_timestamp: string(),
  data_freshness: DataFreshnessStruct,
  indexer_lag_seconds: number(),
});

export const VaultsResponseStruct = type({
  vaults: array(VaultSummaryStruct),
});

const VaultShareValuationStruct = type({
  vault_address: string(),
  vault_key: string(),
  asset_symbol: nullable(string()),
  asset_decimals: number(),
  type: string(),
  log_index: nullable(number()),
  block_number: nullable(number()),
  timestamp: nullable(string()),
  shares_wei: nullable(string()),
  assets_wei: string(),
  rate: nullable(string()),
  source: string(),
});

const VaultShareValuationResultStruct = type({
  tx_hash: string(),
  found: boolean(),
  valuations: array(VaultShareValuationStruct),
});

export const VaultShareValuationsResponseStruct = type({
  address: string(),
  chain_id: number(),
  results: array(VaultShareValuationResultStruct),
  as_of_block: number(),
  as_of_timestamp: string(),
  data_freshness: DataFreshnessStruct,
  indexer_lag_seconds: number(),
});

export const VbaSiweChallengeResponseStruct = type({
  nonce: string(),
  message: string(),
});

export const VbaSiweSessionResponseStruct = type({
  token_type: enums(['bearer']),
  access_token: string(),
  expires_in: number(),
});

const VbaTransferDetailsStruct = type({
  sender_address: nullable(string()),
  recipient_address: string(),
  network: string(),
  amount: string(),
  asset: string(),
  transaction_hash: nullable(string()),
});

const VbaTransferStruct = type({
  event_id: string(),
  transfer_id: string(),
  status: enums(['processing', 'confirmed', 'error']),
  event_timestamp: string(),
  updated_at: string(),
  transfer: VbaTransferDetailsStruct,
});

export const VbaTransfersResponseStruct = type({
  transfers: array(VbaTransferStruct),
});
