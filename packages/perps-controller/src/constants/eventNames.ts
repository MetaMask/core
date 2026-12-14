/**
 * Perps event property keys and values - matching dashboard requirements exactly
 * Event names are defined in MetaMetrics.events.ts as the single source of truth
 */

/**
 * Event property keys - ensures consistent property naming
 */
export const PERPS_EVENT_PROPERTY = {
  // Common properties
  TIMESTAMP: 'timestamp',
  ASSET: 'asset',
  DIRECTION: 'direction',
  SOURCE: 'source',
  TAB_NAME: 'tab_name',
  LOCATION: 'location',

  // Trade properties
  LEVERAGE: 'leverage',
  LEVERAGE_USED: 'leverage_used',
  // Perp UI Interaction `leverage_changed`: prior leverage before the user change
  PREVIOUS_LEVERAGE: 'previous_leverage',
  ORDER_SIZE: 'order_size',
  MARGIN_USED: 'margin_used',
  ORDER_TYPE: 'order_type', // lowercase per dashboard
  SCALE_ORDER_COUNT: 'scale_order_count',
  SCALE_RANGE_PCT: 'scale_range_pct',
  SCALE_SKEW: 'scale_skew',
  REDUCE_ONLY: 'reduce_only',
  ORDER_TIMESTAMP: 'order_timestamp',
  LIMIT_PRICE: 'limit_price',
  FEES: 'fees',
  FEE: 'fee',
  METAMASK_FEE: 'metamask_fee',
  METAMASK_FEE_RATE: 'metamask_fee_rate',
  DISCOUNT_PERCENTAGE: 'discount_percentage',
  ESTIMATED_REWARDS: 'estimated_rewards',
  ASSET_PRICE: 'asset_price',
  COMPLETION_DURATION: 'completion_duration',

  // Position properties
  OPEN_POSITION: 'open_position',
  OPEN_ORDER: 'open_order',
  OPEN_POSITION_SIZE: 'open_position_size',
  UNREALIZED_PNL_DOLLAR: 'unrealized_dollar_pnl',
  UNREALIZED_PNL_PERCENT: 'unrealized_percent_pnl',
  CLOSE_VALUE: 'close_value',
  CLOSE_PERCENTAGE: 'close_percentage',
  CLOSE_TYPE: 'close_type',
  PERCENTAGE_CLOSED: 'percentage_closed',
  PNL_DOLLAR: 'dollar_pnl',
  PNL_PERCENT: 'percent_pnl',
  RECEIVED_AMOUNT: 'received_amount',

  // Order type variations
  CURRENT_ORDER_TYPE: 'current_order_type',
  SELECTED_ORDER_TYPE: 'selected_order_type',

  // Funding properties
  SOURCE_CHAIN: 'source_chain',
  SOURCE_ASSET: 'source_asset',
  SOURCE_AMOUNT: 'source_amount',
  DESTINATION_AMOUNT: 'destination_amount',
  NETWORK_FEE: 'network_fee',
  WITHDRAWAL_AMOUNT: 'withdrawal_amount',

  // Chart properties
  INTERACTION_TYPE: 'interaction_type',
  TIME_SERIE_SELECTED: 'time_serie_selected',
  CANDLE_PERIOD: 'candle_period',
  CHART_LIBRARY: 'chart_library',
  ASSET_TYPE: 'asset_type',

  // Risk management properties
  STOP_LOSS_PRICE: 'stop_loss_price',
  STOP_LOSS_PERCENT: 'stop_loss_percent',
  TAKE_PROFIT_PRICE: 'take_profit_price',
  TAKE_PROFIT_PERCENT: 'take_profit_percent',
  POSITION_SIZE: 'position_size',
  POSITION_AGE: 'position_age',
  LIQUIDATION_DISTANCE_OLD: 'liquidation_distance_old',
  LIQUIDATION_DISTANCE_NEW: 'liquidation_distance_new',

  // Notification properties
  NOTIFICATION_TYPE: 'notification_type',

  // Other properties
  INPUT_METHOD: 'input_method', // camelCase per requirements
  ACTION_TYPE: 'action_type',
  SETTING_TYPE: 'setting_type',
  FAILURE_REASON: 'failure_reason',
  WARNING_TYPE: 'warning_type',
  WARNING_MESSAGE: 'warning_message',
  ERROR_TYPE: 'error_type',
  ERROR_MESSAGE: 'error_message',
  AB_TESTS: 'ab_tests',
  COMPLETION_DURATION_TUTORIAL: 'completion_duration_tutorial',
  STEPS_VIEWED: 'steps_viewed',
  VIEW_OCCURRENCES: 'view_occurrences',
  AMOUNT_FILLED: 'amount_filled',
  REMAINING_AMOUNT: 'remaining_amount',
  NUMBER_POSITIONS_CLOSED: 'number_positions_closed',
  NUMBER_ORDERS_CANCELED: 'number_orders_canceled',

  // Tutorial carousel navigation properties
  PREVIOUS_SCREEN: 'previous_screen',
  CURRENT_SCREEN: 'current_screen',
  SCREEN_POSITION: 'screen_position',
  TOTAL_SCREENS: 'total_screens',
  NAVIGATION_METHOD: 'navigation_method',
  STATUS: 'status',
  SCREEN_TYPE: 'screen_type',
  SCREEN_NAME: 'screen_name',
  ACTION: 'action',
  RETRY_ATTEMPTS: 'retry_attempts',
  SHOW_BACK_BUTTON: 'show_back_button',
  ATTEMPT_NUMBER: 'attempt_number',

  // PnL Hero Card properties
  IMAGE_SELECTED: 'image_selected',
  TAB_NUMBER: 'tab_number',

  // VIP rewards properties
  VIP_TIER: 'vip_tier',
  VIP_DISCOUNT: 'vip_discount',

  // Entry point tracking properties
  BUTTON_CLICKED: 'button_clicked',
  BUTTON_LOCATION: 'button_location',

  // Balance properties
  HAS_PERP_BALANCE: 'has_perp_balance',

  // Service interruption banner
  OUTAGE_BANNER_SHOWN: 'outage_banner_shown',

  // Geo-blocking properties (TAT-2337: track geo-blocked withdrawals for monitoring)
  IS_GEO_BLOCKED: 'is_geo_blocked',

  // TP/SL differentiation properties
  HAS_TAKE_PROFIT: 'has_take_profit',
  HAS_STOP_LOSS: 'has_stop_loss',
  TAKE_PROFIT_PERCENTAGE: 'take_profit_percentage',
  STOP_LOSS_PERCENTAGE: 'stop_loss_percentage',
  // Auto Close TP/SL RoE sign toggle (`'+'` | `'-'`)
  ROE_SIGN: 'roe_sign',
  // Watchlist/Favorites properties
  FAVORITES_COUNT: 'favorites_count',

  // Scroll tracking properties
  SECTION_VIEWED: 'section_viewed',

  // Discovery analytics properties
  SOURCE_SECTION: 'source_section',
  RESULT_COUNT: 'result_count',
  SECTION_NAME: 'section_name',
  SECTION_INDEX: 'section_index',
  SECTIONS_DISPLAYED: 'sections_displayed',
  WATCHLIST_COUNT: 'watchlist_count',
  WATCHLIST_MARKETS: 'watchlist_markets',

  // Order value (USD $ value of the order)
  ORDER_VALUE: 'order_value',

  // Market category filter (for market list screen)
  MARKET_CATEGORY: 'market_category',

  // Pay with any token (PERPS_TRADE_TRANSACTION)
  TRADE_WITH_TOKEN: 'trade_with_token',
  MM_PAY_TOKEN_SELECTED: 'mm_pay_token_selected',
  MM_PAY_NETWORK_SELECTED: 'mm_pay_network_selected',

  // Pay-with UI (PERPS_UI_INTERACTION)
  INITIAL_PAYMENT_METHOD: 'initial_payment_method',
  NEW_PAYMENT_METHOD: 'new_payment_method',

  // Slippage properties
  MAX_SLIPPAGE_PCT: 'max_slippage_pct',
  MAX_SLIPPAGE_SOURCE: 'max_slippage_source',
  ESTIMATED_SLIPPAGE_PCT: 'estimated_slippage_pct',
  PRICE_DELTA_BPS: 'price_delta_bps',

  // Account setup / abstraction mode (PERPS_ACCOUNT_SETUP)
  ABSTRACTION_MODE: 'abstraction_mode',
  PREVIOUS_ABSTRACTION_MODE: 'previous_abstraction_mode',

  // Entry point / discovery attribution
  ENTRY_POINT: 'entry_point',
  DISCOVERY_SOURCE: 'discovery_source',
  PERP_DISCOVERY_SOURCE: 'perp_discovery_source',

  // UTM attribution context
  UTM_SOURCE: 'utm_source',
  UTM_MEDIUM: 'utm_medium',
  UTM_CAMPAIGN: 'utm_campaign',
  UTM_CONTENT: 'utm_content',
  UTM_TERM: 'utm_term',

  // Watchlist membership at event time
  WATCHLISTED: 'watchlisted',

  // HyperLiquid protocol fee rate on trade + close
  HL_FEE_RATE: 'hl_fee_rate',

  // Bulk action correlation id for batch close/cancel
  BULK_ACTION_ID: 'bulk_action_id',

  // Client environment (Extension supplies value)
  ENVIRONMENT_TYPE: 'environment_type',

  // Order funnel / consideration + quote properties
  ORDER_CONTEXT: 'order_context',
  ORDER_SIZE_PERCENT: 'order_size_percent',
  LIMIT_PRICE_INPUT_TYPE: 'limit_price_input_type',
  LIMIT_PRICE_INPUT_PRESET: 'limit_price_input_preset',
  ORDER_HAS_TP: 'order_has_tp',
  ORDER_HAS_SL: 'order_has_sl',
  QUOTE_LATENCY_MS: 'quote_latency_ms',
  ERROR_REASON: 'error_reason',
  SAVED_ORDER: 'saved_order',
  DEFAULT_PAYMENT_TOKEN: 'default_payment_token',
  DEFAULT_SIZE_AMOUNT: 'default_size_amount',
  DEFAULT_LEVERAGE: 'default_leverage',
  DEFAULT_AUTO_CLOSE: 'default_auto_close',
  ORDER_EXECUTION_LATENCY_MS: 'order_execution_latency_ms',
  SCREEN_CONTEXT: 'screen_context',
  FROM_TOKEN: 'from_token',
  FROM_CHAIN: 'from_chain',
  TO_TOKEN: 'to_token',
  TO_CHAIN: 'to_chain',

  // Search / discovery query properties
  SEARCH_QUERY: 'search_query',
  RESULTS_COUNT: 'results_count',
  RESULT_RANK: 'result_rank',
  // Search intent (`discovery` / `intent` / `browse`) — not Lite/Pro UI mode
  MODE: 'mode',
  CURRENT_TOKEN: 'current_token',

  // Lite/Pro interface mode (`'lite' | 'pro'`)
  PERPS_MODE: 'perps_mode',

  // Sort / filter properties
  SORT_FIELD: 'sort_field',
  SORT_DIRECTION: 'sort_direction',
  FILTER_CATEGORY: 'filter_category',

  // Time-on-screen for abandon tracking
  TIME_ON_SCREEN_MS: 'time_on_screen_ms',

  // Search funnel properties. The query text itself is `SEARCH_QUERY`.
  /** Queries sent in the search session, reported when it is abandoned. */
  QUERY_COUNT: 'query_count',
  TIME_IN_SEARCH_MS: 'time_in_search_ms',
  TIME_TO_TAP_MS: 'time_to_tap_ms',
  QUERY_LENGTH: 'query_length',
  HAS_RESULTS: 'has_results',
  /** Filter chips active when this query event was sent. */
  ACTIVE_CHIPS: 'active_chips',

  // Chase termination properties
  FILL_PCT_AT_TERMINATE: 'fill_pct_at_terminate',

  // Related-markets interaction properties. The tapped market is `ASSET` and
  // its one-based slot in the list is `RESULT_RANK`.
  /** Market whose page listed the related market. */
  SOURCE_MARKET: 'source_market',
  /**
   * Collection the related markets were drawn from. Not `MARKET_CATEGORY`
   * (the tapped market's own category) or `FILTER_CATEGORY` (a list filter).
   */
  CATEGORY: 'category',

  // Chart interaction properties (interaction `CHART_INTERACTED`). Existing
  // keys carry the rest: the environment is `ENVIRONMENT_TYPE`, the candle
  // period `CANDLE_PERIOD` (the new period on a timeframe change), the
  // number of open positions and orders `OPEN_POSITION` and `OPEN_ORDER`
  // (counts, not booleans), a position's side `DIRECTION`, and the time the
  // chart was shown `TIME_ON_SCREEN_MS` (milliseconds, not seconds). Entering
  // or leaving fullscreen is a `CHART_INTERACTION` value, not a `STATUS`.
  /** What the trader did on the chart, a `PERPS_EVENT_VALUE.CHART_INTERACTION`. */
  CHART_INTERACTION: 'chart_interaction',
  /** The chart style, such as `candles` or `line`. */
  CHART_TYPE: 'chart_type',
  /** The perps venue the event belongs to, a `PerpsProviderType`. */
  PROVIDER: 'provider',
  /** The venue order the event is about. */
  ORDER_ID: 'order_id',
  /** The order price's signed distance from the mark price, in percent. */
  PRICE_DISTANCE_PCT: 'price_distance_pct',
  /** An order or trigger price before the trader moved it. */
  OLD_PRICE: 'old_price',
  /** An order or trigger price after the trader moved it. */
  NEW_PRICE: 'new_price',
  /** `PERPS_EVENT_VALUE.ACTION.TP` or `PERPS_EVENT_VALUE.ACTION.SL`. */
  TP_SL_TYPE: 'tp_sl_type',
  INDICATOR_NAME: 'indicator_name',
  /** Indicators on the chart after the change. */
  INDICATOR_COUNT: 'indicator_count',
  DRAWING_NAME: 'drawing_name',
  /** Drawings on the chart after the change. */
  DRAWING_COUNT: 'drawing_count',
  /**
   * The candle period before a timeframe change; the new one is
   * `CANDLE_PERIOD`. Named like `PREVIOUS_LEVERAGE`.
   */
  PREVIOUS_CANDLE_PERIOD: 'previous_candle_period',
  /** The chart style before a chart type change; the new one is `CHART_TYPE`. */
  PREVIOUS_CHART_TYPE: 'previous_chart_type',

  // Cross margin properties. `margin_type` is not a property of any venue
  // trade or fill (it is a per-asset account setting), so it has to be stamped
  // on our own events to make cross adoption and volume measurable.
  /** Collateral mode of the position or order, a `PERPS_EVENT_VALUE.MARGIN_TYPE`. */
  MARGIN_TYPE: 'margin_type',
  /** Cross account margin ratio, 0 to 1 (maintenance margin over account value). */
  MARGIN_RATIO: 'margin_ratio',
  /** Cross account leverage (total notional position over account value). */
  ACCOUNT_LEVERAGE: 'account_leverage',
  /** User property: whether the account holds at least one cross position. */
  HAS_CROSS_POSITION: 'has_cross_position',
  /** Total notional, in USD, of the account's cross positions. */
  CROSS_NOTIONAL_USD: 'cross_notional_usd',
  /** Total notional, in USD, of the account's isolated positions. */
  ISOLATED_NOTIONAL_USD: 'isolated_notional_usd',
  /** Margin mode before a `margin_mode_changed` interaction. */
  FROM_MODE: 'from_mode',
  /** Margin mode after a `margin_mode_changed` interaction. */
  TO_MODE: 'to_mode',
  /** Why a margin mode switch was blocked. */
  REASON: 'reason',
  /** UI surface that showed the explainer, chip or alert. */
  SURFACE: 'surface',
  /** CTA the user took from the cross add-margin unavailable state. */
  CTA_TAKEN: 'cta_taken',
  /** Margin ratio tier shown on the health chip. */
  RATIO_TIER: 'ratio_tier',
  /** Margin ratio tier that triggered an alert. */
  TIER: 'tier',
  /** Margin ratio shown on an alert, 0 to 1. */
  RATIO: 'ratio',
  /** Withdrawal amount the user asked for, in USD. */
  REQUESTED: 'requested',
  /** Venue-reported withdrawable amount, in USD. */
  WITHDRAWABLE: 'withdrawable',
  /** Margin ratio before a withdrawal, 0 to 1. */
  RATIO_BEFORE: 'ratio_before',
  /** Margin ratio after a withdrawal, 0 to 1. */
  RATIO_AFTER: 'ratio_after',
} as const;

/**
 * Property value constants
 */
export const PERPS_EVENT_VALUE = {
  DIRECTION: {
    LONG: 'long',
    SHORT: 'short',
  },
  ORDER_TYPE: {
    MARKET: 'market',
    LIMIT: 'limit',
    // Trigger placements are emitted verbatim by TradingService, so the enum has
    // to list them for dashboards keyed on `order_type`.
    STOP_MARKET: 'stop_market',
    STOP_LIMIT: 'stop_limit',
    TAKE_PROFIT_MARKET: 'take_profit_market',
    TAKE_PROFIT_LIMIT: 'take_profit_limit',
    // Strategy placements, likewise emitted verbatim.
    TWAP: 'twap',
    SCALE: 'scale',
    CHASE: 'chase',
  },
  ORDER_TYPE_CAPITALIZED: {
    MARKET: 'market',
    LIMIT: 'limit',
  },
  CHART_LIBRARY: {
    LIGHTWEIGHT: 'lightweight',
    ADVANCED: 'advanced',
  },
  /** Values of `chart_interaction` on a `chart_interacted` interaction. */
  CHART_INTERACTION: {
    PLACE_ORDER: 'place_order',
    EDIT_ORDER: 'edit_order',
    CANCEL_ORDER: 'cancel_order',
    CLOSE_POSITION: 'close_position',
    TP_SL: 'tp_sl',
    INDICATOR: 'indicator',
    DRAWING: 'drawing',
    TIMEFRAME_CHANGED: 'timeframe_changed',
    CHART_TYPE_CHANGED: 'chart_type_changed',
    FULLSCREEN_ENTERED: 'fullscreen_entered',
    FULLSCREEN_EXITED: 'fullscreen_exited',
    CHART_VIEWED: 'chart_viewed',
  },
  ASSET_TYPE: {
    SPOT: 'spot',
    PERP: 'perp',
  },
  INPUT_METHOD: {
    SLIDER: 'slider',
    KEYBOARD: 'keyboard',
    PRESET: 'preset',
    MANUAL: 'manual',
    PERCENTAGE_BUTTON: 'percentage_button',
  },
  SOURCE: {
    BANNER: 'banner',
    NOTIFICATION: 'notification',
    MAIN_ACTION_BUTTON: 'main_action_button',
    POSITION_TAB: 'position_tab',
    PERP_MARKETS: 'perp_markets',
    DEEPLINK: 'deeplink',
    TUTORIAL: 'tutorial',
    TRADE_SCREEN: 'trade_screen',
    /**
     * A trade, cancel or close the trader started by acting on a trading
     * chart itself (an order line or chart menu), inline or fullscreen.
     * `FULL_SCREEN_CHART` is a flow opened from the controls of a fullscreen
     * chart screen, as Mobile's fullscreen chart.
     */
    CHART: 'chart',
    HOMESCREEN_TAB: 'homescreen_tab',
    PERP_ASSET_SCREEN: 'perp_asset_screen',
    PERP_MARKET: 'perp_market',
    PERP_MARKET_SEARCH: 'perp_market_search',
    POSITION_SCREEN: 'position_screen',
    BOTTOM_NAV_BAR: 'bottom_nav_bar',
    TP_SL_VIEW: 'tp_sl_view',
    PERPS_HOME: 'perps_home',
    PERPS_TUTORIAL: 'perps_tutorial',
    PERPS_HOME_EMPTY_STATE: 'perps_home_empty_state',
    PERPS_ASSET_SCREEN_NO_FUNDS: 'perps_asset_screen_no_funds',
    TRADE_MENU_ACTION: 'trade_menu_action',
    WALLET_HOME: 'wallet_home',
    HOME_SECTION: 'home_section',
    TOOLTIP: 'tooltip',
    MAGNIFYING_GLASS: 'magnifying_glass',
    CRYPTO_BUTTON: 'crypto_button',
    STOCKS_BUTTON: 'stocks_button',
    CLOSE_TOAST: 'close_toast',
    // Perps home section sources (for navigation tracking)
    PERPS_HOME_POSITION: 'perps_home_position',
    PERPS_HOME_ORDERS: 'perps_home_orders',
    PERPS_HOME_WATCHLIST: 'perps_home_watchlist',
    PERPS_HOME_EXPLORE_CRYPTO: 'perps_home_explore_crypto',
    PERPS_HOME_EXPLORE_STOCKS: 'perps_home_explore_stocks',
    PERPS_HOME_ACTIVITY: 'perps_home_activity',
    // Explore/Trending page source
    EXPLORE: 'explore',
    // Market list tab sources
    PERPS_MARKET_LIST_ALL: 'perps_market_list_all',
    PERPS_MARKET_LIST_CRYPTO: 'perps_market_list_crypto',
    PERPS_MARKET_LIST_STOCKS: 'perps_market_list_stocks',
    // Other navigation sources
    PERPS_TAB: 'perps_tab',
    WALLET_MAIN_ACTION_MENU: 'wallet_main_action_menu',
    PUSH_NOTIFICATION: 'push_notification',
    ORDER_BOOK: 'order_book',
    FULL_SCREEN_CHART: 'full_screen_chart',
    STOP_LOSS_PROMPT_BANNER: 'stop_loss_prompt_banner',
    // Position management sources
    OPEN_POSITION: 'open_position',
    POSITION_CLOSE_TOAST: 'position_close_toast',
    TRADE_DETAILS: 'trade_details',
    // Geo-block trigger sources (for tracking what action was blocked)
    DEPOSIT_BUTTON: 'deposit_button',
    WITHDRAW_BUTTON: 'withdraw_button',
    TRADE_ACTION: 'trade_action',
    ADD_FUNDS_ACTION: 'add_funds_action',
    CANCEL_ORDER: 'cancel_order',
    ASSET_DETAIL_SCREEN: 'asset_detail_screen',
    MARKET_INSIGHTS: 'market_insights',
    // TAT-2449: Geo-block sources for close/modify actions
    CLOSE_POSITION_ACTION: 'close_position_action',
    MODIFY_POSITION_ACTION: 'modify_position_action',
    // Geo-block sources for order book actions
    ORDER_BOOK_LONG_BUTTON: 'order_book_long_button',
    ORDER_BOOK_SHORT_BUTTON: 'order_book_short_button',
    ORDER_BOOK_CLOSE_BUTTON: 'order_book_close_button',
    ORDER_BOOK_MODIFY_BUTTON: 'order_book_modify_button',
    // Geo-block sources for position management actions
    AUTO_CLOSE_ACTION: 'auto_close_action',
    ADJUST_MARGIN_ACTION: 'adjust_margin_action',
    STOP_LOSS_PROMPT_ADD_MARGIN: 'stop_loss_prompt_add_margin',
    STOP_LOSS_PROMPT_SET_SL: 'stop_loss_prompt_set_sl',
    // Geo-block sources for bulk actions
    CLOSE_ALL_POSITIONS_BUTTON: 'close_all_positions_button',
    CANCEL_ALL_ORDERS_BUTTON: 'cancel_all_orders_button',
    RELATED_MARKETS: 'related_markets',
  },
  WARNING_TYPE: {
    MINIMUM_DEPOSIT: 'minimum_deposit',
    MINIMUM_ORDER_SIZE: 'minimum_order_size',
    INSUFFICIENT_BALANCE: 'insufficient_balance',
  },
  ERROR_TYPE: {
    NETWORK: 'network',
    APP_CRASH: 'app_crash',
    BACKEND: 'backend',
    VALIDATION: 'validation',
    WARNING: 'warning',
  },
  // Standardized error message keys for PERP_ERROR events
  // These should be used instead of localized strings for consistent analytics
  ERROR_MESSAGE_KEY: {
    ORDER_CHANGED_FROM_LIMIT_TO_MARKET: 'order_changed_from_limit_to_market',
    OPEN_CROSS_MARGIN_POSITION_DETECTED: 'open_cross_margin_position_detected',
    INSUFFICIENT_BALANCE: 'insufficient_balance',
    ORDER_FAILED: 'order_failed',
    GEO_RESTRICTION: 'geo_restriction',
    MINIMUM_ORDER_SIZE: 'minimum_order_size',
    MAXIMUM_LEVERAGE_EXCEEDED: 'maximum_leverage_exceeded',
    PRICE_DEVIATION_TOO_HIGH: 'price_deviation_too_high',
    MARKET_AT_CAPACITY: 'market_at_capacity',
    NETWORK_ERROR: 'network_error',
    CONNECTION_FAILED: 'connection_failed',
    POSITION_UPDATE_FAILED: 'position_update_failed',
    TP_SL_UPDATE_FAILED: 'tp_sl_update_failed',
    MARGIN_UPDATE_FAILED: 'margin_update_failed',
    UNKNOWN: 'unknown',
  },
  SOURCE_SECTION: {
    // Home sections
    POSITIONS: 'positions',
    ORDERS: 'orders',
    WATCHLIST: 'watchlist',
    WHATS_HAPPENING: 'whats_happening',
    PRODUCTS: 'products',
    TOP_GAINERS: 'top_gainers',
    TOP_LOSERS: 'top_losers',
    CRYPTO: 'crypto',
    COMMODITY: 'commodity',
    STOCK: 'stock',
    FOREX: 'forex',
    // Explore sections
    PERPS_MOVERS: 'perps_movers',
    PERPS_CRYPTO: 'perps_crypto',
    PERPS_STOCKS_COMMODITIES: 'perps_stocks_commodities',
    PERPS_MARKETS: 'perps_markets',
    // Market list sections
    ALL_MARKETS: 'all_markets',
    NEW: 'new',
    ACTIVE_SEARCH: 'active_search',
  },
  SECTION_NAME: {
    BALANCE: 'balance',
    POSITIONS: 'positions',
    ORDERS: 'orders',
    WATCHLIST: 'watchlist',
    WHATS_HAPPENING: 'whats_happening',
    PRODUCTS: 'products',
    TOP_MOVERS: 'top_movers',
    EXPLORE: 'explore',
    EXPLORE_CRYPTO: 'explore_crypto',
    EXPLORE_COMMODITIES: 'explore_commodities',
    EXPLORE_STOCKS: 'explore_stocks',
    EXPLORE_FOREX: 'explore_forex',
    RECENTLY_ADDED: 'recently_added',
    RECENT_ACTIVITY: 'recent_activity',
  },
  INTERACTION_TYPE: {
    TAP: 'tap',
    ZOOM: 'zoom',
    SLIDE: 'slide',
    SEARCH_CLICKED: 'search_clicked',
    ORDER_TYPE_VIEWED: 'order_type_viewed',
    ORDER_TYPE_SELECTED: 'order_type_selected',
    // Lite market page: opening the Trade on sheet and saving a new venue.
    TRADE_ON_SHEET_OPENED: 'trade_on_sheet_opened',
    TRADE_ON_VENUE_CHANGED: 'trade_on_venue_changed',
    /** @deprecated Use LEVERAGE_CHANGED instead for clarity */
    SETTING_CHANGED: 'setting_changed',
    /**
     * Perp UI Interaction `leverage_changed`. Properties include `leverage`
     * and `previous_leverage`.
     */
    LEVERAGE_CHANGED: 'leverage_changed',
    TUTORIAL_STARTED: 'tutorial_started',
    TUTORIAL_COMPLETED: 'tutorial_completed',
    TUTORIAL_NAVIGATION: 'tutorial_navigation',
    CANDLE_PERIOD_VIEWED: 'candle_period_viewed',
    CANDLE_PERIOD_CHANGED: 'candle_period_changed',
    FAVORITE_TOGGLED: 'favorite_toggled',
    BUTTON_CLICKED: 'button_clicked',
    // Position management interactions
    CONTACT_SUPPORT: 'contact_support',
    STOP_LOSS_ONE_CLICK_PROMPT: 'stop_loss_one_click_prompt',
    ADD_MARGIN: 'add_margin',
    REMOVE_MARGIN: 'remove_margin',
    INCREASE_EXPOSURE: 'increase_exposure',
    REDUCE_EXPOSURE: 'reduce_exposure',
    FLIP_POSITION: 'flip_position',
    // Hero card interactions
    DISPLAY_HERO_CARD: 'display_hero_card',
    SHARE_PNL_HERO_CARD: 'share_pnl_hero_card',
    // Chart interactions
    FULL_SCREEN_CHART: 'full_screen_chart',
    // Pay-with interactions
    PAYMENT_TOKEN_SELECTOR: 'payment_token_selector',
    PAYMENT_METHOD_CHANGED: 'payment_method_changed',
    // Deposit + order (pay-with token) cancel
    CANCEL_TRADE_WITH_TOKEN: 'cancel_trade_with_token',
    // Slippage interactions
    SLIPPAGE_CONFIG_OPENED: 'slippage_config_opened',
    SLIPPAGE_CONFIG_CHANGED: 'slippage_config_changed',
    SLIPPAGE_LIMIT_BLOCKED_ORDER: 'slippage_limit_blocked_order',
    SCALE_CONFIG_CHANGED: 'scale_config_changed',
    SCALE_VALIDATION_ERROR_SHOWN: 'scale_validation_error_shown',
    // Auto Close TP/SL RoE sign toggle
    TPSL_ROE_SIGN_TOGGLED: 'tpsl_roe_sign_toggled',
    // Discovery analytics
    MARKET_LIST_FILTER: 'market_list_filter',
    // Sort / filter interactions
    SORT_APPLIED: 'sort_applied',
    FILTER_APPLIED: 'filter_applied',
    // Chase interactions
    CHASE_BACKGROUNDED_CONVERTED: 'chase_backgrounded_converted',
    CHASE_TERMINATED: 'chase_terminated',
    CHASE_CONCURRENCY_LIMIT_HIT: 'chase_concurrency_limit_hit',
    CHASE_MAX_DISTANCE_HIT: 'chase_max_distance_hit',
    CHASE_REPRICE: 'chase_reprice',
    // Close-all interactions
    CLOSE_ALL_TAPPED: 'close_all_tapped',
    CLOSE_ALL_CONFIRMED: 'close_all_confirmed',
    CLOSE_ALL_CANCELLED: 'close_all_cancelled',
    // Chart and order-book panel interactions
    CHART_OPENED: 'chart_opened',
    CHART_CLOSED: 'chart_closed',
    ORDER_BOOK_OPENED: 'order_book_opened',
    ORDER_BOOK_CLOSED: 'order_book_closed',
    // A trader's action on a trading chart; `chart_interaction` says which.
    CHART_INTERACTED: 'chart_interacted',
    // Related-markets interactions
    RELATED_MARKET_CLICKED: 'related_market_clicked',
    RELATED_MARKETS_HEADER_TAPPED: 'related_markets_header_tapped',
    // Search interactions
    SEARCH_RESULT_TAPPED: 'search_result_tapped',
    SEARCH_CHIP_TAPPED: 'search_chip_tapped',
    SEARCH_SIGNAL_TILE_TAPPED: 'search_signal_tile_tapped',
    // Pay-with token selector dismissed
    PAYMENT_TOKEN_SELECTOR_DISMISSED: 'payment_token_selector_dismissed',
    // Cross margin interactions
    MARGIN_MODE_SHEET_OPENED: 'margin_mode_sheet_opened',
    MARGIN_MODE_CHANGED: 'margin_mode_changed',
    MARGIN_MODE_SWITCH_BLOCKED: 'margin_mode_switch_blocked',
    CROSS_FIRST_TIME_CONFIRMATION_SHOWN: 'cross_first_time_confirmation_shown',
    CROSS_FIRST_TIME_CONFIRMATION_ACCEPTED:
      'cross_first_time_confirmation_accepted',
    CROSS_MARGIN_EXPLAINER_VIEWED: 'cross_margin_explainer_viewed',
    ADD_MARGIN_UNAVAILABLE_CROSS_SHOWN: 'add_margin_unavailable_cross_shown',
    MARGIN_HEALTH_CHIP_SHOWN: 'margin_health_chip_shown',
    MARGIN_HEALTH_CHIP_TAPPED: 'margin_health_chip_tapped',
    MARGIN_RATIO_ALERT_SHOWN: 'margin_ratio_alert_shown',
    MARGIN_RATIO_ALERT_CTA_TAPPED: 'margin_ratio_alert_cta_tapped',
    WITHDRAW_BLOCKED_INSUFFICIENT_WITHDRAWABLE:
      'withdraw_blocked_insufficient_withdrawable',
    WITHDRAW_RISK_CONFIRMATION_SHOWN: 'withdraw_risk_confirmation_shown',
    WITHDRAW_RISK_CONFIRMED: 'withdraw_risk_confirmed',
    DEPOSIT_MARGIN_PREVIEW_SHOWN: 'deposit_margin_preview_shown',
  },
  /** Values of `margin_type` on trade, close, cancel and risk events. */
  MARGIN_TYPE: {
    CROSS: 'cross',
    ISOLATED: 'isolated',
  },
  MAX_SLIPPAGE_SOURCE: {
    DEFAULT: 'default',
    USER_CONFIGURED: 'user_configured',
  },
  ACTION_TYPE: {
    START_TRADING: 'start_trading',
    SKIP: 'skip',
    STOP_LOSS_SET: 'stop_loss_set',
    TAKE_PROFIT_SET: 'take_profit_set',
    ADL_LEARN_MORE: 'adl_learn_more',
    LEARN_MORE: 'learn_more',
    FAVORITE_MARKET: 'favorite_market',
    UNFAVORITE_MARKET: 'unfavorite_market',
  },
  NOTIFICATION_TYPE: {
    POSITION_LIQUIDATED: 'position_liquidated',
    TP_EXECUTED: 'tp_executed',
    SL_EXECUTED: 'sl_executed',
    LIMIT_ORDER_EXECUTED: 'limit_order_executed',
    // Analytics schema value for the app-background conversion notification.
    CHASE_BACKGROUNDED: 'chase_backgrounded',
  },
  CLOSE_TYPE: {
    FULL: 'full',
    PARTIAL: 'partial',
  },
  NAVIGATION_METHOD: {
    SWIPE: 'swipe',
    CONTINUE_BUTTON: 'continue_button',
    PROGRESS_DOT: 'progress_dot',
  },
  STATUS: {
    VIEWED: 'viewed',
    STARTED: 'started',
    COMPLETED: 'completed',
    INITIATED: 'initiated',
    SUBMITTED: 'submitted',
    EXECUTED: 'executed',
    PARTIALLY_FILLED: 'partially_filled',
    FAILED: 'failed',
    SUCCESS: 'success',
    ALREADY_ENABLED: 'already_enabled',
    MIGRATION_REQUIRED: 'migration_required',
    // Emitted when a migration attempt is skipped because it is not applicable
    // (e.g. the user has no Hyperliquid account yet — nothing to migrate).
    // Distinguishes expected no-ops from real failures in dashboards.
    NOT_APPLICABLE: 'not_applicable',
    // Chart order and drawing statuses (Terminal `chart_interacted`)
    CRAFTED: 'crafted',
    DRAGGED: 'dragged',
    DROPPED: 'dropped',
    CANCELLED: 'cancelled',
    MODIFIED: 'modified',
    TAPPED: 'tapped',
  },
  SCREEN_TYPE: {
    MARKETS: 'markets',
    MARKET_LIST: 'market_list',
    ASSET_DETAILS: 'asset_details',
    TRADING: 'trading',
    /** @deprecated Use PERPS_HOME or WALLET_HOME_PERPS_TAB instead */
    HOMESCREEN: 'homescreen',
    PERPS_HOME: 'perps_home',
    WALLET_HOME_PERPS_TAB: 'wallet_home_perps_tab',
    POSITION_CLOSE: 'position_close',
    LEVERAGE: 'leverage',
    TUTORIAL: 'tutorial',
    WITHDRAWAL: 'withdrawal',
    TP_SL: 'tp_sl',
    CREATE_TPSL: 'create_tpsl',
    EDIT_TPSL: 'edit_tpsl',
    DEPOSIT_INPUT: 'deposit_input',
    DEPOSIT_REVIEW: 'deposit_review',
    CLOSE_ALL_POSITIONS: 'close_all_positions',
    CANCEL_ALL_ORDERS: 'cancel_all_orders',
    PNL_HERO_CARD: 'pnl_hero_card',
    ORDER_BOOK: 'order_book',
    ERROR: 'error',
    // Market list tab screen types
    MARKET_LIST_ALL: 'market_list_all',
    MARKET_LIST_CRYPTO: 'market_list_crypto',
    MARKET_LIST_STOCKS: 'market_list_stocks',
    // Additional screens
    FULL_SCREEN_CHART: 'full_screen_chart',
    ACTIVITY: 'activity',
    INCREASE_EXPOSURE: 'increase_exposure',
    ADD_MARGIN: 'add_margin',
    REMOVE_MARGIN: 'remove_margin',
    GEO_BLOCK_NOTIF: 'geo_block_notif',
    COMPLIANCE_BLOCK_NOTIF: 'compliance_block_notif',
    // Deposit + order (pay-with token) cancel toast
    CANCEL_TRADE_WITH_TOKEN_TOAST: 'cancel_trade_with_token_toast',
    // Search result screen states
    SEARCH_RESULTS_SHOWN: 'search_results_shown',
    SEARCH_NO_RESULTS: 'search_no_results',
  },
  SETTING_TYPE: {
    LEVERAGE: 'leverage',
    SLIPPAGE: 'slippage',
    SCALE_START_PRICE: 'start_price',
    SCALE_END_PRICE: 'end_price',
    SCALE_TOTAL_ORDERS: 'total_orders',
    SCALE_SIZE_SKEW: 'size_skew',
  },
  SCREEN_NAME: {
    CONNECTION_ERROR: 'connection_error',
    PERPS_HERO_CARD: 'perps_hero_card',
    PERPS_ACTIVITY_HISTORY: 'perps_activity_history',
    PERPS_HOME: 'perps_home',
    PERPS_MARKET_DETAILS: 'perps_market_details',
    PERPS_ORDER: 'perps_order',
  },
  ACTION: {
    CONNECTION_RETRY: 'connection_retry',
    CONNECTION_GO_BACK: 'connection_go_back',
    SHARE: 'share',
    // Risk management actions
    ADD_MARGIN: 'add_margin',
    REMOVE_MARGIN: 'remove_margin',
    EDIT_TP_SL: 'edit_tp_sl',
    CREATE_TP_SL: 'create_tp_sl',
    // TP/SL specific actions for risk management events
    TP: 'tp',
    SL: 'sl',
    TPSL: 'tpsl',
    // Trade transaction actions - differentiates new position from adding to existing
    CREATE_POSITION: 'create_position',
    INCREASE_EXPOSURE: 'increase_exposure',
    // Flip position actions with direction specificity
    FLIP_LONG_TO_SHORT: 'flip_long_to_short',
    FLIP_SHORT_TO_LONG: 'flip_short_to_long',
    // Order funnel abandonment
    ABANDON_ORDER: 'abandon_order',
    // Chart indicator, drawing and favorite actions (Terminal `chart_interacted`)
    ADD: 'add',
    REMOVE: 'remove',
    EDIT: 'edit',
    FAVORITE: 'favorite',
    UNFAVORITE: 'unfavorite',
  },
  // Risk management sources
  RISK_MANAGEMENT_SOURCE: {
    TRADE_SCREEN: 'trade_screen',
    POSITION_SCREEN: 'position_screen',
    STOP_LOSS_PROMPT_BANNER: 'stop_loss_prompt_banner',
  },
  PERPS_HISTORY_TABS: {
    TRADES: 'trades',
    ORDERS: 'orders',
    FUNDING: 'funding',
    DEPOSITS: 'deposits',
  },
  /** Value for mm_pay_token_selected when user pays with Perps balance (not a token) */
  MM_PAY_TOKEN: {
    PERPS_BALANCE: 'Perps Balance',
  },
  BUTTON_CLICKED: {
    DEPOSIT: 'deposit',
    WITHDRAW: 'withdraw',
    PERPS_HOME: 'perps_home',
    TUTORIAL: 'tutorial',
    TOOLTIP: 'tooltip',
    MARKET_LIST: 'market_list',
    OPEN_POSITION: 'open_position',
    MAGNIFYING_GLASS: 'magnifying_glass',
    CRYPTO: 'crypto',
    STOCKS: 'stocks',
    COMMODITIES: 'commodities',
    FOREX: 'forex',
    NEW: 'new',
    GIVE_FEEDBACK: 'give_feedback',
    WATCHLIST: 'watchlist',
    TOP_MOVERS: 'top_movers',
    WHATS_HAPPENING: 'whats_happening',
    // Order + position management CTAs
    PLACE_ORDER: 'place_order',
    CLOSE: 'close',
    REDUCE_EXPOSURE: 'reduce_exposure',
  },
  BUTTON_LOCATION: {
    PERPS_HOME: 'perps_home',
    PERPS_TUTORIAL: 'perps_tutorial',
    PERPS_HOME_EMPTY_STATE: 'perps_home_empty_state',
    PERPS_ASSET_SCREEN: 'perps_asset_screen',
    PERPS_TAB: 'perps_tab',
    TRADE_MENU_ACTION: 'trade_menu_action',
    WALLET_HOME: 'wallet_home',
    MARKET_LIST: 'market_list',
    SCREEN: 'screen',
    TOOLTIP: 'tooltip',
    PERP_MARKET_DETAILS: 'perp_market_details',
    ORDER_BOOK: 'order_book',
    FULL_SCREEN_CHART: 'full_screen_chart',
    ASSET_DETAILS: 'asset_details',
  },
} as const;

export type PerpsMaxSlippageSource =
  (typeof PERPS_EVENT_VALUE.MAX_SLIPPAGE_SOURCE)[keyof typeof PERPS_EVENT_VALUE.MAX_SLIPPAGE_SOURCE];
