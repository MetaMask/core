/**
 * Captured Lighter mainnet payloads, recorded verbatim from the venue's
 * public endpoints (2026-12-09). The account-kind, tier and fee claims the
 * Lighter provider makes rest on these rows, not on prose; tests drive
 * their assertions from them.
 *
 * Documented-example payloads (marked) come from the venue's API reference
 * instead, where a live capture needs an auth token no test can mint.
 */

/**
 * `GET /api/v1/trades?role=taker&sort_by=timestamp&limit=100`, trade
 * 43042065818: the BID side (account 739666) is the taker and pays
 * `taker_fee: 50` — 0.5 bps, the fee a Plus-class account pays — while the
 * maker pays 28 ticks, the published premium_7 rate. The row also carries
 * a live integrator fee (300 ticks to collector 755668). The order ids
 * exceed the safe-integer range, so the parsed numeric fields are rounded
 * doubles and the paired `*_id_str` strings are the exact identities.
 */
export const CAPTURED_MAINNET_50_TICK_TRADE_WIRE = {
  trade_id: 43042065818,
  trade_id_str: '43042065818',
  tx_hash:
    'ce553b463c9770d7e423c1d331f0a5c5882e31d522e1e1cc6de4cc66a05e681cd4309ccbdfffbeb3',
  type: 'trade',
  market_id: 181,
  market_symbol: 'US100',
  market_kind: 'perps',
  size: '0.005956',
  price: '26555',
  usd_amount: '158.161580',
  // The order ids are parsed JSON numbers: their digits exceed the
  // safe-integer range, so the parsed double rounds (ask_id reads ...120
  // at runtime) and the paired *_id_str strings are the exact identities.
  ask_id: Number('51228445837383122'),
  ask_id_str: '51228445837383122',
  bid_id: Number('51509920659134609'),
  bid_id_str: '51509920659134609',
  ask_client_id: 93431490005346,
  ask_client_id_str: '93431490005346',
  bid_client_id: 0,
  bid_client_id_str: '0',
  ask_account_id: 702386,
  bid_account_id: 739666,
  is_maker_ask: true,
  block_height: 422349420,
  timestamp: 1796823634297,
  taker_fee: 50,
  taker_position_size_before: '-0.012425',
  taker_entry_quote_before: '329.876768',
  taker_initial_margin_fraction_before: 500,
  maker_fee: 28,
  maker_position_size_before: '0.607075',
  maker_entry_quote_before: '16123.234419',
  maker_initial_margin_fraction_before: 3333,
  transaction_time: 1796823634323349,
  integrator_taker_fee: 300,
  integrator_taker_fee_collector_index: 755668,
  ask_order_version: 0,
  bid_order_version: 0,
};

/**
 * `GET /api/v1/account?by=index&value=739666`, the BID-side account of the
 * captured fill: a fee-bearing tier account reports the REGULAR account
 * kind 0. The `positions` array is elided to its first row for size.
 */
export const CAPTURED_FEE_PAYING_ACCOUNT_WIRE = {
  code: 0,
  account_type: 0,
  index: 739666,
  l1_address: '0x987c53423e877aA41042069A5eF30F83A247D429',
  cancel_all_time: 0,
  total_order_count: 0,
  total_isolated_order_count: 0,
  pending_order_count: 0,
  available_balance: '68.339447',
  status: 1,
  collateral: '76.991813',
  transaction_time: 1796823634323349,
  account_trading_mode: 1,
  account_index: 739666,
  name: '',
  description: '',
  can_invite: true,
  referral_points_percentage: '',
  can_rfq: true,
  can_rfq_market_ids: [],
  agent_enabled: false,
  created_at: 0,
  metadata: { color: '' },
  positions: [
    {
      market_id: 0,
      symbol: 'ETH',
      initial_margin_fraction: '5.00',
      open_order_count: 0,
      pending_order_count: 0,
      position_tied_order_count: 0,
      sign: 1,
      position: '0.0000',
      avg_entry_price: '0.00',
      position_value: '-0.000000',
      unrealized_pnl: '0.000000',
      realized_pnl: '0.000000',
      liquidation_price: '0',
      margin_mode: 0,
      margin_set_flag: 1,
      allocated_margin: '0.000000',
    },
  ],
};

/**
 * `GET /api/v1/account?by=index&value=702386`, the ASK-side account of the
 * captured fill: a maker paying the premium_7 rate also reports the
 * REGULAR account kind 0. The `positions` array is elided to its first row
 * for size.
 */
export const CAPTURED_PREMIUM_CLASS_ACCOUNT_WIRE = {
  code: 0,
  account_type: 0,
  index: 702386,
  l1_address: '0xE4530B5e2DEA920FC3Ab876cf6F911e074F20BDd',
  cancel_all_time: 0,
  total_order_count: 181,
  total_isolated_order_count: 0,
  pending_order_count: 0,
  available_balance: '2528051.560215',
  status: 1,
  collateral: '3414591.504626',
  transaction_time: 1796823638488223,
  account_trading_mode: 0,
  account_index: 702386,
  name: '',
  description: '',
  can_invite: true,
  referral_points_percentage: '',
  can_rfq: true,
  can_rfq_market_ids: [],
  agent_enabled: false,
  created_at: 0,
  metadata: { color: '' },
  positions: [
    {
      market_id: 2,
      symbol: 'SOL',
      initial_margin_fraction: '33.33',
      open_order_count: 12,
      pending_order_count: 0,
      position_tied_order_count: 0,
      sign: -1,
      position: '9.050',
      avg_entry_price: '62.388',
      position_value: '564.647600',
      unrealized_pnl: '-0.036200',
      realized_pnl: '0.000000',
      liquidation_price: '356468.1887306289',
      total_funding_paid_out: '0.000000',
      margin_mode: 0,
      margin_set_flag: 1,
      allocated_margin: '0.000000',
    },
  ],
};

/**
 * SOL row from `GET /api/v1/orderBookDetails?market_id=2` (mainnet,
 * 2026-12-17), limited to the fields decoded by the client. This is a
 * separate response from the account capture above.
 */
export const CAPTURED_SOL_ORDER_BOOK_DETAIL_WIRE = {
  symbol: 'SOL',
  market_id: 2,
  market_type: 'perp',
  status: 'active',
  taker_fee: '0.0000',
  maker_fee: '0.0000',
  min_base_amount: '0.055',
  min_quote_amount: '10.000000',
  supported_size_decimals: 3,
  supported_price_decimals: 3,
  supported_quote_decimals: 6,
  last_trade_price: 55.573,
  default_initial_margin_fraction: 666,
  min_initial_margin_fraction: 400,
  maintenance_margin_fraction: 240,
  daily_trades_count: 99553,
  daily_base_token_volume: 647612.276,
  daily_quote_token_volume: 35325368.108842,
  daily_price_low: 52.962,
  daily_price_high: 55.812,
  daily_price_change: 0.48641122543080845,
  open_interest: 105433.879,
  daily_chart: {},
};

/**
 * `GET /api/v1/publicPoolsMetadata?index=281474976710654&limit=1`, the
 * staking pool row: pooled accounts report kind 2.
 */
export const CAPTURED_STAKING_POOL_WIRE = {
  code: 0,
  account_index: 281474976710653,
  created_at: 1737101233,
  master_account_index: 4,
  account_type: 2,
  name: 'ETH 3x long',
  l1_address: '0xb01CD2bf96559C3Ca27C844B88E36Ea47465DBa0',
  annual_percentage_yield: -35.99134609231978,
  sharpe_ratio: -0.7868939050574414,
  status: 1,
  operator_fee: '0.0000',
  total_asset_value: '132.448746',
  total_spot_value: '0',
  total_perps_value: '132.448746',
  total_shares: 16671037,
};

/**
 * `GET /api/v1/publicPoolsMetadata?index=281474976710655&limit=1`, the
 * Lighter Liquidity Provider pool: the LLP reports kind 3.
 */
export const CAPTURED_LLP_POOL_WIRE = {
  code: 0,
  account_index: 281474976710654,
  created_at: 1737098583,
  master_account_index: 1,
  account_type: 3,
  name: 'Lighter Liquidity Provider (LLP)',
  l1_address: '0x0000000000000000000000000000000000000000',
  annual_percentage_yield: 23.7639854487469,
  sharpe_ratio: 3.774680991992735,
  status: 0,
  operator_fee: '0.0000',
  total_asset_value: '82127566.12955104',
  total_spot_value: '1804948.763569',
  total_perps_value: '82127566.129551',
  total_shares: 22218810696,
};

/**
 * The public pool row, from the venue's own `publicPoolsMetadata` example:
 * public pools report kind 1. No live public pool existed on mainnet at
 * capture time, so this row is the documented example, not a live capture.
 */
export const DOCUMENTED_PUBLIC_POOL_WIRE = {
  account_index: 3,
  account_type: 1,
  name: 'example pool',
};

/**
 * The tier vocabulary, captured verbatim from the public
 * `GET /api/v1/feeTiers` `user_tiers` list: the tier names an
 * `accountLimits` `user_tier_name` can carry, with each tier's fee ticks
 * (1e6 = 100%). The private MetaMask tiers are absent by design.
 */
export const CAPTURED_FEE_TIER_NAMES = [
  'standard',
  'plus',
  'premium',
  'premium_1',
  'premium_2',
  'premium_3',
  'premium_4',
  'premium_5',
  'premium_6',
  'premium_7',
] as const;

/**
 * An `accountLimits` body, from the venue's API reference example
 * (docs.lighter.xyz/api/account/accountLimits), left snake_case exactly as
 * the wire sends it, before camelization. A live capture needs an auth
 * token this environment cannot mint; the example carries the documented
 * shape and the Standard tier's values.
 */
export const DOCUMENTED_ACCOUNT_LIMITS_WIRE = {
  code: 200,
  max_llp_percentage: 25,
  user_tier: 'std',
  can_create_public_pool: true,
  max_llp_amount: '1000000',
  current_maker_fee_tick: 0,
  current_taker_fee_tick: 0,
  effective_lit_stakes: '0',
  leased_lit: '0',
  user_tier_name: 'standard',
  user_tier_last_update: 1737098583000,
  bo_user_tier_name: 'bo_standard',
  bo_fee_rate: 0.72,
  volume_quota_remaining: '1010780',
  volume_quota_cap: '15000000',
  volume_quota_purchase_cap: '30000000',
};
