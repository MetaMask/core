/**
 * Lighter Protocol Type Definitions
 *
 * Types for the zkLighter REST API, the Go/WASM signer bridge, and
 * provider configuration. No SDK dependency — shapes are derived from
 * the public API (https://apidocs.lighter.xyz) and the reference
 * WebView bridge (elliottech/lighter-go, `web-wasm` branch).
 */

// ============================================================================
// Network Configuration Types
// ============================================================================

/**
 * Lighter Network type - mainnet or testnet
 */
export type LighterNetwork = 'mainnet' | 'testnet';

/**
 * Lighter endpoint configuration for a single network
 */
export type LighterEndpointConfig = {
  http: string;
  ws: string;
};

/**
 * Lighter endpoints for all networks
 */
export type LighterEndpoints = {
  mainnet: LighterEndpointConfig;
  testnet: LighterEndpointConfig;
};

// ============================================================================
// Signer Bridge (WASM seam)
// ============================================================================

/**
 * A single call into the Lighter Go/WASM signer.
 *
 * Mirrors the postMessage protocol of the reference React Native WebView
 * bridge (`{ function, params }`), so a WebView-backed bridge on mobile and
 * an in-process WASM bridge in Node are interchangeable implementations.
 */
export type LighterCreateOrderWireParams = [
  marketId: number,
  clientOrderIndex: number,
  baseAmount: string,
  price: string,
  isAsk: number,
  orderType: number,
  timeInForce: number,
  reduceOnly: number,
  triggerPrice: string,
  orderExpiry: number,
];

export type LighterGroupedOrderWireParams = [
  ...first: LighterCreateOrderWireParams,
  ...second: LighterCreateOrderWireParams,
];

export type LighterCreateClientWireParams = [
  chainId: number,
  accountIndex: number,
  nonce: number,
  apiKeyIndex: number,
];

export type LighterSignChangePubKeyWireParams = [
  accountIndex: number,
  l1Signature: string,
  nonce: number,
  apiKeyIndex: number,
];

/**
 * Optional trailing integrator attribution of a create / grouped / modify
 * transaction: the partner account the fee accrues to and the per-side fee
 * ticks (1e6 = 100%; 100 = 1 bp). The pinned signer (elliottech/lighter-go
 * v1.0.16, `web-wasm/main.go` `integratorAttributes`) reads them AFTER the
 * nonce, omits unset ones from the signed attributes, and rejects a fee
 * without an index — callers pass all three values or none.
 */
export type LighterIntegratorFeeWireArgs = [
  integratorAccountIndex: number,
  integratorTakerFee: number,
  integratorMakerFee: number,
];

export type LighterSignCreateOrderWireParams = [
  accountIndex: number,
  ...order: LighterCreateOrderWireParams,
  nonce: number,
  ...integratorFee: Partial<LighterIntegratorFeeWireArgs>,
];

/** Native OTO/OCO use two orders; OTOCO uses a parent and two children. */
export type LighterSignCreateGroupedOrdersWireParams =
  | [
      accountIndex: number,
      groupingType: 1 | 2,
      orderCount: 2,
      ...orders: LighterGroupedOrderWireParams,
      nonce: number,
      ...integratorFee: Partial<LighterIntegratorFeeWireArgs>,
    ]
  | [
      accountIndex: number,
      groupingType: 3,
      orderCount: 3,
      ...parentAndFirstChild: LighterGroupedOrderWireParams,
      ...secondChild: LighterCreateOrderWireParams,
      nonce: number,
      ...integratorFee: Partial<LighterIntegratorFeeWireArgs>,
    ];

/** Seven-argument ModifyOrder ABI of the pinned embedded signer. */
export type LighterSignModifyOrderWireParams = [
  accountIndex: number,
  marketIndex: number,
  orderIndex: string,
  baseAmount: number,
  price: number,
  triggerPrice: number,
  nonce: number,
  ...integratorFee: Partial<LighterIntegratorFeeWireArgs>,
];

/**
 * Wire params of `_getApproveIntegratorTransaction`, which builds the
 * plaintext the user signs with their L1 account to approve an integrator.
 * The spot maximums are zero: this approval is perps-only.
 */
export type LighterGetApproveIntegratorTransactionWireParams = [
  accountIndex: number,
  nonce: number,
  apiKeyIndex: number,
  integratorAccountIndex: number,
  maxPerpsTakerFee: number,
  maxPerpsMakerFee: number,
  maxSpotTakerFee: number,
  maxSpotMakerFee: number,
  approvalExpiry: number,
];

export type LighterSignApproveIntegratorWireParams = [
  accountIndex: number,
  l1Signature: string,
  nonce: number,
  apiKeyIndex: number,
  integratorAccountIndex: number,
  maxPerpsTakerFee: number,
  maxPerpsMakerFee: number,
  maxSpotTakerFee: number,
  maxSpotMakerFee: number,
  approvalExpiry: number,
];

export type LighterSignCancelOrderWireParams = [
  accountIndex: number,
  marketId: number,
  orderId: string,
  nonce: number,
];

export type LighterSignUpdateLeverageWireParams = [
  accountIndex: number,
  marketId: number,
  leverageImfHundredths: number,
  marginMode: number,
  nonce: number,
];

export type LighterSignUpdateMarginWireParams = [
  accountIndex: number,
  marketId: number,
  amount: number,
  direction: number,
  nonce: number,
];

export type LighterSignWithdrawWireParams = [
  accountIndex: number,
  assetIndex: number,
  routeType: number,
  amount: string,
  nonce: number,
];

/**
 * An L2 transfer to another Lighter account, as quoted by a provider that
 * moves funds out of Lighter (for example a Relay withdrawal).
 */
export type LighterTransferParams = {
  /**
   * Index of the Lighter account the transfer was quoted for. The transfer is
   * refused when the provider would sign for another account.
   */
  accountIndex: number;
  /**
   * Address that owns the Lighter account being debited. The transfer is
   * signed by the selected wallet, so it is refused when that is another
   * account.
   */
  eoa: string;
  toAccountIndex: number;
  assetIndex: number;
  fromRouteType: number;
  toRouteType: number;
  /** Amount in the smallest unit of the asset. */
  amount: number;
  /** Fee in the smallest unit of USDC. */
  usdcFee: number;
  /** 32-byte hex string that identifies the transfer to its recipient. */
  memo: string;
};

export type LighterTransferResult = {
  success: boolean;
  txHash?: string;
  error?: string;
};

/**
 * Wire params of `_getTransferTransaction`, which builds the plaintext the
 * user signs with their L1 account to authorize an L2 transfer.
 */
export type LighterGetTransferTransactionWireParams = [
  accountIndex: number,
  nonce: number,
  apiKeyIndex: number,
  toAccountIndex: number,
  assetIndex: number,
  fromRouteType: number,
  toRouteType: number,
  amount: number,
  usdcFee: number,
  /** 32 bytes, as numbers. */
  memo: number[],
];

export type LighterSignTransferWireParams = [
  accountIndex: number,
  l1Signature: string,
  nonce: number,
  apiKeyIndex: number,
  toAccountIndex: number,
  assetIndex: number,
  fromRouteType: number,
  toRouteType: number,
  amount: number,
  usdcFee: number,
  /** 32 bytes, as numbers. */
  memo: number[],
];

export type LighterCreateAuthTokenWireParams = [
  accountIndex: number,
  apiKeyIndex: number,
];

export type LighterSignerOperationDefinition<
  Params extends unknown[],
  Result,
> = {
  params: Params;
  result: Result;
};

export type LighterSignerOperationMap = {
  _createClient: LighterSignerOperationDefinition<
    LighterCreateClientWireParams,
    LighterCreateClientResult
  >;
  _signChangePubKey: LighterSignerOperationDefinition<
    LighterSignChangePubKeyWireParams,
    LighterSignChangePubKeyResult
  >;
  _signCreateOrder: LighterSignerOperationDefinition<
    LighterSignCreateOrderWireParams,
    LighterTxResult
  >;
  _signCreateGroupedOrders: LighterSignerOperationDefinition<
    LighterSignCreateGroupedOrdersWireParams,
    LighterTxResult
  >;
  _signModifyOrder: LighterSignerOperationDefinition<
    LighterSignModifyOrderWireParams,
    LighterTxResult
  >;
  _signCancelOrder: LighterSignerOperationDefinition<
    LighterSignCancelOrderWireParams,
    LighterTxResult
  >;
  _signUpdateLeverage: LighterSignerOperationDefinition<
    LighterSignUpdateLeverageWireParams,
    LighterTxResult
  >;
  _signUpdateMargin: LighterSignerOperationDefinition<
    LighterSignUpdateMarginWireParams,
    LighterTxResult
  >;
  _signWithdraw: LighterSignerOperationDefinition<
    LighterSignWithdrawWireParams,
    LighterTxResult
  >;
  _getTransferTransaction: LighterSignerOperationDefinition<
    LighterGetTransferTransactionWireParams,
    LighterGetTransferTransactionResult
  >;
  _signTransfer: LighterSignerOperationDefinition<
    LighterSignTransferWireParams,
    LighterTxResult
  >;
  _getApproveIntegratorTransaction: LighterSignerOperationDefinition<
    LighterGetApproveIntegratorTransactionWireParams,
    LighterGetTransferTransactionResult
  >;
  _signApproveIntegrator: LighterSignerOperationDefinition<
    LighterSignApproveIntegratorWireParams,
    LighterTxResult
  >;
  _createAuthToken: LighterSignerOperationDefinition<
    LighterCreateAuthTokenWireParams,
    LighterCreateAuthTokenResult
  >;
};

export type LighterSignerOperation = keyof LighterSignerOperationMap;

export type LighterWasmCall<
  Operation extends LighterSignerOperation = LighterSignerOperation,
> = Operation extends LighterSignerOperation
  ? {
      function: Operation;
      params: LighterSignerOperationMap[Operation]['params'];
    }
  : never;

export type LighterSignerResult<Operation extends LighterSignerOperation> =
  LighterSignerOperationMap[Operation]['result'];

/** Public metadata needed to create or restore a client-owned venue signer. */
export type LighterCreateClientParams = {
  chainId: number;
  accountIndex: number;
  apiKeyIndex: number;
  nonce: number;
  /** Expected Core wallet binding. Hosts must reject a different selected account. */
  walletAddress?: string;
};

/**
 * Transport-agnostic seam to the Lighter Go/WASM signer.
 *
 * Implementations:
 * - Mobile: off-screen WebView loading the locally-bundled
 *   `wasm-wrapper.standalone.html`, dispatching calls via postMessage.
 * - Node (e2e): in-process `WebAssembly.instantiate` via Go's `wasm_exec.js`.
 */
export type LighterSignerBridge = {
  /**
   * Return requested slots whose keys can be restored from local storage or
   * wallet-owned deterministic derivation. This must never generate unrelated
   * random keys for slots reported as recoverable. Core still verifies the
   * derived public key against the venue before reusing any registration.
   * When both discovery hooks exist, Core uses this hook exclusively;
   * getStoredKeyIndices is the fallback only when this hook is absent.
   *
   * A bridge that generates keys locally reports only the slots its current
   * key was registered in, and uses getReplaceableKeyIndices to place a new
   * key.
   */
  getRecoverableKeyIndices?(params: {
    chainId: number;
    accountIndex: number;
    apiKeyIndices: number[];
    walletAddress?: string;
  }): Promise<number[]>;
  /**
   * Opt in to device-key recovery. Return only requested slots whose private
   * keys are persisted locally for this network and account. No key material
   * crosses this boundary. Core verifies public-key ownership before reuse.
   */
  getStoredKeyIndices?(params: {
    chainId: number;
    accountIndex: number;
    apiKeyIndices: number[];
    walletAddress?: string;
  }): Promise<number[]>;
  /**
   * Opt in to registering a locally generated key, for bridges that cannot
   * recover a key from the wallet (a browser session key). Called during key
   * setup when discovery found no slot holding the bridge's key.
   *
   * Return the occupied slots, from `apiKeys`, whose current key this bridge
   * may replace with its new key (an old key it owned, an expired session
   * key), most preferred first. Core tries them in order, registering the new
   * key through its nonce ledger and pending registration record, and only
   * into a slot that still holds the listed public key. Free slots come after
   * them, even when nothing is recoverable. Requires a discovery hook.
   */
  getReplaceableKeyIndices?(params: {
    chainId: number;
    accountIndex: number;
    /** The account's registered trading slots and their public keys. */
    apiKeys: { apiKeyIndex: number; publicKey: string }[];
    walletAddress?: string;
  }): Promise<number[]>;

  /**
   * Create or restore the client-owned venue signer. The implementation owns
   * key generation and persistence; Core never receives the seed or private
   * key.
   *
   * @param params - Public venue/session metadata required by the signer.
   */
  createClient(
    params: LighterCreateClientParams,
  ): Promise<LighterCreateClientResult>;

  /**
   * Execute one WASM signer call and resolve with its result object.
   *
   * @param call - The function name and positional params to invoke.
   */
  execute<Operation extends LighterSignerOperation>(
    call: LighterWasmCall<Operation>,
  ): Promise<LighterSignerResult<Operation>>;

  /**
   * Optional subscription to bridge resets (WebView reload / process
   * loss). The provider uses it to invalidate its cached signer session
   * IMMEDIATELY instead of learning about the reset from the next failed
   * trading call.
   *
   * @param listener - Invoked on every reset.
   * @returns Unsubscribe function.
   */
  onReset?(listener: () => void): () => void;

  /**
   * Optional hook to re-arm the bridge after a reload (WebView remount).
   */
  reset?(): void;
};

// ============================================================================
// WASM signer response shapes (from lighter-go react-native/src/lighterSdk.ts)
// ============================================================================

/**
 * Response of `_createClient` / `_createClientByPrv`.
 */
export type LighterCreateClientResult = {
  success: boolean;
  /** Venue public key, hex (80 chars / 40 bytes, Schnorr over ECgFp5). */
  pk: string;
  pubKeySuccess: boolean;
  /**
   * ChangePubKey plaintext body to be signed with EIP-191 `personal_sign`
   * by the user's L1 (EVM) account.
   */
  body: string;
  error?: string;
};

/**
 * Response of `_getTransferTransaction` and
 * `_getApproveIntegratorTransaction`: the plaintext the user's L1 account
 * signs with EIP-191 `personal_sign`.
 */
export type LighterGetTransferTransactionResult = {
  success?: boolean;
  pubKeySuccess?: boolean;
  /** Transfer plaintext to be signed with EIP-191 `personal_sign`. */
  body: string;
  error?: string;
};

/**
 * Response of `_signChangePubKey`.
 */
export type LighterSignChangePubKeyResult = {
  /** Serialized L2 transaction JSON (includes the injected `L1Sig`). */
  txInfo: string;
  /**
   * Signed transaction hash (pinned WASM contract: the signing RESULT
   * carries the hash; `txInfo` never does). Required for the durable
   * dispatch ledger's exact-identity reconciliation.
   */
  txHash?: string;
  error?: string;
};

/**
 * Response of `_createAuthToken`.
 */
export type LighterCreateAuthTokenResult = {
  token: string;
  deadline: number;
  error?: string;
};

/**
 * Response of signing functions returning a full L2 transaction
 * (`_signCreateOrder`, `_signCancelOrder`, ...).
 */
export type LighterTxResult = {
  txInfo: string;
  txHash?: string;
  error?: string;
};

// ============================================================================
// Auth Configuration
// ============================================================================

/**
 * Lighter auth/config passed at construction time.
 */
export type LighterAuthConfig = {
  /** Whether the Lighter provider is enabled via local override. */
  enabled?: boolean;
  /** Lighter account index (assigned at first deposit). */
  accountIndex?: number;
  /** API key slot to register/use (0-254). */
  apiKeyIndex?: number;
  /**
   * The client's MetaMask fee collector account index — the integrator
   * Lighter credits the MetaMask fee to (mainnet and testnet resolved
   * separately by the controller from `providerCredentials.lighter`).
   * Without one this provider charges no integrator fee and the MetaMask
   * tier move defers: the venue grants the private MetaMask tier only to
   * accounts that have approved the integrator (Partner Attribution).
   */
  integratorAccountIndex?: number;
};

// ============================================================================
// REST API response shapes (subset used by the POC)
//
// The zkLighter wire format is snake_case; LighterClientService converts
// keys to camelCase at the fetch boundary so these parsed shapes follow
// package conventions.
// ============================================================================

/**
 * One market entry from `GET /api/v1/orderBooks`.
 */
export type LighterOrderBookMeta = {
  symbol: string;
  marketId: number;
  marketType: string;
  status: string;
  takerFee: string;
  makerFee: string;
  minBaseAmount: string;
  minQuoteAmount: string;
  supportedSizeDecimals: number;
  supportedPriceDecimals: number;
  supportedQuoteDecimals: number;
};

/**
 * Response of `GET /api/v1/orderBooks`.
 */
export type LighterOrderBooksResponse = {
  code: number;
  orderBooks: LighterOrderBookMeta[];
};

/**
 * Market stats from `GET /api/v1/orderBookDetails`.
 */
export type LighterOrderBookDetail = LighterOrderBookMeta & {
  lastTradePrice: number;
  /** Default initial margin fraction, hundredths of a percent (666 = 6.66%). */
  defaultInitialMarginFraction?: number;
  /** Minimum initial margin fraction, hundredths of a percent (400 → 25x max). */
  minInitialMarginFraction?: number;
  /** Maintenance margin fraction, hundredths of a percent (240 = 2.4%). */
  maintenanceMarginFraction?: number;
  dailyTradesCount: number;
  dailyBaseTokenVolume: number;
  dailyQuoteTokenVolume: number;
  dailyPriceLow: number;
  dailyPriceHigh: number;
  dailyPriceChange: number;
  openInterest: number;
  dailyChart: Record<string, number>;
};

/**
 * Response of `GET /api/v1/orderBookDetails`.
 */
export type LighterOrderBookDetailsResponse = {
  code: number;
  orderBookDetails: LighterOrderBookDetail[];
};

/**
 * One integrator (partner) account the account has approved, from the
 * account endpoints' `approved_integrators[]`
 * (https://apidocs.lighter.xyz, `ApprovedIntegrator`). Fields the venue
 * omits stay unknown, never zero.
 */
export type LighterApprovedIntegrator = {
  /** The integrator (partner) account the fees accrue to. */
  accountIndex: number;
  name?: string;
  /** Approved perps taker fee ceiling, in fee ticks (1e6 = 100%). */
  maxPerpsTakerFee?: number;
  /** Approved perps maker fee ceiling, in fee ticks (1e6 = 100%). */
  maxPerpsMakerFee?: number;
  /** Approved spot taker fee ceiling, in fee ticks (1e6 = 100%). */
  maxSpotTakerFee?: number;
  /** Approved spot maker fee ceiling, in fee ticks (1e6 = 100%). */
  maxSpotMakerFee?: number;
  /** Unix milliseconds after which the approval no longer covers orders. */
  approvalExpiry?: number;
};

/**
 * One spot or margin asset reported on an account.
 * https://docs.lighter.xyz/trading/multi-asset-margin
 */
export type LighterAccountAsset = {
  symbol: string;
  assetId: number;
  balance?: string;
  lockedBalance?: string;
  marginBalance?: string;
  /** `'enabled'` when the asset backs margin, otherwise `'disabled'`. */
  marginMode: string;
  multiplier?: string;
};

/**
 * One sub-account from `GET /api/v1/accountsByL1Address` or `account`.
 */
export type LighterSubAccount = {
  code: number;
  accountType: number;
  index: number;
  l1Address: string;
  cancelAllTime: number;
  totalOrderCount: number;
  pendingOrderCount: number;
  status: number;
  /** Venue trading mode: 0 Simple, 1 Unified Trading Account (UTA). */
  accountTradingMode?: number;
  /** Venue-reported Cross-only equity, excluding isolated collateral. */
  crossAssetValue?: string;
  collateral: string;
  availableBalance: string;
  positions?: LighterApiPosition[];
  /** Spot and margin assets reported by the venue. */
  assets?: LighterAccountAsset[];
  /** Integrators this account has approved; absent until one is approved. */
  approvedIntegrators?: LighterApprovedIntegrator[];
};

/**
 * Identity fields returned by `GET /api/v1/accountsByL1Address`.
 *
 * Lighter's address-discovery endpoint may leave balance fields empty even
 * though the full `account` endpoint returns validated decimal values. Account
 * discovery only consumes these identity fields; financial reads continue to
 * use {@link LighterSubAccount} and its stricter response validation.
 */
export type LighterAccountSummary = Pick<
  LighterSubAccount,
  'accountType' | 'index' | 'l1Address'
>;

/**
 * Response of `GET /api/v1/accountsByL1Address`.
 */
export type LighterAccountsByL1AddressResponse = {
  code: number;
  message?: string;
  l1Address: string;
  subAccounts: LighterAccountSummary[];
};

/**
 * Response of `GET /api/v1/account` (`by=index`).
 */
export type LighterAccountResponse = {
  code: number;
  message?: string;
  accounts: LighterSubAccount[];
};

/**
 * The account's tier and current fee rates, from
 * `GET /api/v1/accountLimits` (authenticated; camelized). This is the only
 * endpoint that reports the account's fee tier — the account endpoints'
 * `account_type` is the account kind (regular account vs. pools), not the
 * tier. Fields the venue documents as required may still be omitted
 * ("handle optional properties when decoding responses"); consumers must
 * treat a missing field as unavailable, never as zero.
 */
export type LighterAccountLimits = {
  /** Compact tier code, e.g. `std`. */
  userTier?: string;
  /** Human tier name, e.g. `standard`; `feeTiers` lists the same names. */
  userTierName?: string;
  /** The account's current effective maker fee, in fee ticks (1e6 = 100%). */
  currentMakerFeeTick?: number;
  /** The account's current effective taker fee, in fee ticks (1e6 = 100%). */
  currentTakerFeeTick?: number;
};

/**
 * Response of `GET /api/v1/accountLimits`.
 */
export type LighterAccountLimitsResponse = {
  code: number;
  message?: string;
} & LighterAccountLimits;

/**
 * Venue-wide configuration from `GET /api/v1/systemConfig` (public;
 * camelized). The integrator fee maximums are the platform caps an
 * `ApproveIntegrator` transaction and every integrator fee must respect
 * (fee ticks, 1e6 = 100%): mainnet currently 1000 (10 bps) perps and
 * 10000 (100 bps) spot; testnet 10 (0.1 bp) perps. Fields the venue
 * omits stay unknown, never zero.
 */
export type LighterSystemConfig = {
  code: number;
  message?: string;
  maxIntegratorPerpsTakerFee?: number;
  maxIntegratorPerpsMakerFee?: number;
  maxIntegratorSpotTakerFee?: number;
  maxIntegratorSpotMakerFee?: number;
};

/**
 * One position inside an account payload.
 */
export type LighterApiPosition = {
  marketId: number;
  symbol: string;
  initialMarginFraction?: string;
  openOrderCount: number;
  /** Optional in legacy captures; live mode changes require authoritative counts. */
  pendingOrderCount?: number;
  positionTiedOrderCount?: number;
  /** Isolated collateral allocated to this market, in USDC. */
  allocatedMargin?: string;
  /** 1 = long, -1 = short (sign convention per API). */
  sign: number;
  position: string;
  avgEntryPrice: string;
  positionValue: string;
  unrealizedPnl: string;
  realizedPnl: string;
  liquidationPrice: string;
  /** 0 = cross, 1 = isolated. Older captures omit it (venue default cross). */
  marginMode?: number;
};

/**
 * One API key entry from `GET /api/v1/apikeys`.
 */
export type LighterApiKey = {
  accountIndex: number;
  apiKeyIndex: number;
  nonce: number;
  publicKey: string;
};

/**
 * Response of `GET /api/v1/apikeys`.
 */
export type LighterApiKeysResponse = {
  code: number;
  message?: string;
  apiKeys: LighterApiKey[];
};

/**
 * Response of `GET /api/v1/nextNonce`.
 */
export type LighterNextNonceResponse = {
  code: number;
  message?: string;
  nonce: number;
};

/**
 * Response of `GET /api/v1/tx?by=hash&value=...` (EnrichedTx). Only the
 * identity fields the settlement reconciler verifies are typed; a
 * successful exact-hash match proves the signed payload reached the
 * sequencer.
 */
export type LighterTxLookupResponse = {
  code: number;
  message?: string;
  hash: string;
  accountIndex: number;
  apiKeyIndex: number;
  nonce: number;
  status: number;
};

/**
 * Response of `POST /api/v1/sendTx`.
 */
export type LighterSendTxResponse = {
  code: number;
  message?: string;
  txHash: string;
};

/**
 * One market entry from the `market_stats/all` WebSocket channel
 * (`subscribed/market_stats` snapshot and `update/market_stats` deltas),
 * after snake→camel conversion at the socket boundary.
 */
export type LighterWsMarketStat = {
  symbol: string;
  marketId: number;
  indexPrice: string;
  markPrice: string;
  midPrice: string;
  bestAskPrice: string;
  bestBidPrice: string;
  lastTradePrice: string;
  /** Open interest in USD (not base units, unlike REST `orderBookDetails`). */
  openInterest: string;
  fundingRate: string;
  currentFundingRate?: string;
  dailyQuoteTokenVolume: number;
  dailyPriceChange: number;
};

/**
 * Envelope of a `market_stats` WebSocket message (post-camelization).
 */
export type LighterWsMarketStatsMessage = {
  type: string;
  channel?: string;
  timestamp?: number;
  marketStats?: Record<string, LighterWsMarketStat>;
};

/**
 * Stats block of a `user_stats/{account_index}` WebSocket message
 * (post-camelization). Live-verified against testnet account 28.
 */
export type LighterWsUserStats = {
  collateral: string;
  portfolioValue: string;
  leverage: string;
  availableBalance: string;
  marginUsage: string;
  buyingPower: string;
};

/**
 * Generic account-channel WebSocket envelope (post-camelization):
 * `user_stats` carries `stats`, `account_all_positions` carries `positions`
 * (same field shape as the REST account payload), `account_all_orders`
 * carries `orders` keyed by market id.
 */
export type LighterWsAccountMessage = {
  type: string;
  channel?: string;
  timestamp?: number;
  stats?: LighterWsUserStats;
  positions?: Record<string, LighterApiPosition>;
  orders?: Record<string, LighterApiOrder[]>;
};

/**
 * Minimal structural WebSocket surface the Lighter stream manager uses.
 * Structural (rather than the DOM/Node `WebSocket` type) so platforms and
 * tests can supply any compatible implementation.
 */
export type LighterWebSocketLike = {
  readyState: number;
  send(data: string): void;
  close(): void;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
};

/**
 * Constructor for {@link LighterWebSocketLike} transports.
 */
export type LighterWebSocketCtor = new (url: string) => LighterWebSocketLike;

/**
 * `order_book/{market_id}` WebSocket payload (post-camelization).
 * `subscribed/*` carries a full snapshot; `update/*` carries deltas where
 * `size: "0.000"` removes a level.
 */
export type LighterWsOrderBookMessage = {
  type: string;
  channel?: string;
  timestamp?: number;
  orderBook?: {
    /** Last nonce represented by this snapshot or delta. */
    nonce?: number;
    /** Previous book nonce required before applying an update. */
    beginNonce?: number;
    bids?: { price: string; size: string }[];
    asks?: { price: string; size: string }[];
  };
};

/**
 * `candle/{market_id}/{resolution}` WebSocket payload (post-camelization,
 * candle entries keep the compact t/o/h/l/c/v wire keys).
 */
export type LighterWsCandleMessage = {
  type: string;
  channel?: string;
  timestamp?: number;
  candles?: LighterCandle[];
};

/**
 * One trade entry from the `account_all_trades/{account_index}` channel
 * (post-camelization).
 */
export type LighterWsTrade = {
  tradeId: number;
  marketId: number;
  size: string;
  price: string;
  askId: number;
  bidId: number;
  askAccountId: number;
  bidAccountId: number;
  isMakerAsk: boolean;
  timestamp: number;
  /** Realized pnl per side; may be omitted on opens or adds, as in REST trades. */
  askAccountPnl?: string;
  bidAccountPnl?: string;
  /**
   * The side's effective fee rate in fee ticks (1e6 = 100%; 100 = 1 bp),
   * omitted when zero. Verified against live mainnet payloads and the
   * venue's fee formula: the USDC fee paid is
   * `usd_amount × fee_ticks / 1e6`.
   */
  takerFee?: number | string;
  makerFee?: number | string;
  /**
   * The side's integrator (partner) fee rate in fee ticks, omitted when
   * zero, plus the collector account it was credited to. A separate
   * charge on top of the venue's own rate above
   * (https://docs.lighter.xyz/developers/integration-guides/partner-attribution).
   */
  integratorTakerFee?: number | string;
  integratorTakerFeeCollectorIndex?: number;
  integratorMakerFee?: number | string;
  integratorMakerFeeCollectorIndex?: number;
  /** The trade's quote value in USDC, as in REST trades. */
  usdAmount?: string;
  /**
   * Exact decimal-string forms of the venue order and trade identities,
   * when the channel carries them: order ids exceed the safe-integer range
   * on captured mainnet rows, where the numeric field is rounded.
   */
  tradeIdStr?: string;
  askIdStr?: string;
  bidIdStr?: string;
  takerPositionSizeBefore?: string;
  makerPositionSizeBefore?: string;
  /** Whether the side's position sign changed; omission is unknown. */
  takerPositionSignChanged?: boolean;
  makerPositionSignChanged?: boolean;
};

/**
 * `account_all_trades/{account_index}` WebSocket payload (post-camelization).
 */
export type LighterWsTradesMessage = {
  type: string;
  channel?: string;
  timestamp?: number;
  trades?: Record<string, LighterWsTrade[]>;
};

/**
 * One trade from `GET /api/v1/trades` (post-camelization).
 */
export type LighterRestTrade = {
  tradeIdStr?: string;
  bidIdStr?: string;
  askIdStr?: string;
  tradeId: number;
  txHash: string;
  type: string;
  marketId: number;
  size: string;
  price: string;
  usdAmount: string;
  askId: number;
  bidId: number;
  askAccountId: number;
  bidAccountId: number;
  isMakerAsk: boolean;
  timestamp: number;
  /** Realized pnl for the ask-side account, signed USDC; may be omitted on opens or adds. */
  askAccountPnl?: string;
  /** Realized pnl for the bid-side account, signed USDC; may be omitted on opens or adds. */
  bidAccountPnl?: string;
  /**
   * The side's effective fee rate in fee ticks (1e6 = 100%; 100 = 1 bp),
   * omitted when zero. Verified against live mainnet payloads and the
   * venue's fee formula: the USDC fee paid is
   * `usd_amount × fee_ticks / 1e6`
   * (https://docs.lighter.xyz/developers/integration-guides/partner-attribution).
   */
  takerFee?: number | string;
  makerFee?: number | string;
  /**
   * The side's integrator (partner) fee rate in fee ticks, omitted when
   * zero, plus the collector account it was credited to. A separate
   * charge on top of the venue's own rate above.
   */
  integratorTakerFee?: number | string;
  integratorTakerFeeCollectorIndex?: number;
  integratorMakerFee?: number | string;
  integratorMakerFeeCollectorIndex?: number;
  /** Position size (absolute) of each side before the trade executed. */
  takerPositionSizeBefore: string;
  makerPositionSizeBefore: string;
  /** Whether the side's position sign changed (crossed or left zero); omission is unknown. */
  takerPositionSignChanged?: boolean;
  makerPositionSignChanged?: boolean;
};

/**
 * Response of `GET /api/v1/trades`.
 */
export type LighterTradesResponse = {
  code: number;
  message?: string;
  nextCursor?: string;
  trades: LighterRestTrade[];
};

/**
 * One public trade from `GET /api/v1/recentTrades` or the `trade/{market_id}`
 * WebSocket channel (post-camelization). Only the fields the public trade
 * feed reads; the venue sends more.
 */
export type LighterPublicTrade = {
  tradeId: number;
  tradeIdStr?: string;
  txHash: string;
  marketId: number;
  size: string;
  price: string;
  /** True when the maker sold, so the taker (aggressor) bought. */
  isMakerAsk: boolean;
  timestamp: number;
};

/** `GET /api/v1/recentTrades` response (post-camelization). */
export type LighterRecentTradesResponse = {
  code: number;
  message?: string;
  trades: LighterPublicTrade[];
};

/**
 * `trade/{market_id}` WebSocket payload (post-camelization). `subscribed/trade`
 * carries the venue's recent trades, `update/trade` each new batch.
 */
export type LighterWsPublicTradesMessage = {
  type?: string;
  channel?: string;
  trades?: unknown;
};

/** Query parameters supported by the Lighter trades endpoint. */
export type LighterTradesQuery = {
  /** Exact uint60 order ID; a number would lose precision for large IDs. */
  orderIndex?: string;
  /** False preserves individual trade identities for reconciliation. */
  aggregate?: boolean;
  limit: number;
  cursor?: string;
  from?: number;
  marketId?: number;
};

/**
 * One entry from `GET /api/v1/positionFunding` (post-camelization).
 */
export type LighterPositionFunding = {
  timestamp: number;
  marketId: number;
  fundingId: number;
  change: string;
  rate: string;
  positionSize: string;
  positionSide: string;
};

/**
 * Response of `GET /api/v1/positionFunding`.
 */
export type LighterPositionFundingsResponse = {
  code: number;
  message?: string;
  positionFundings: LighterPositionFunding[];
  nextCursor?: string;
};

/**
 * One record from `GET /api/v1/pnl` (post-camelization).
 */
export type LighterPnlRecord = {
  timestamp: number;
  tradePnl: number;
  inflow: number;
  outflow: number;
  volume: number;
};

/**
 * Response of `GET /api/v1/pnl`.
 */
export type LighterPnlResponse = {
  code: number;
  message?: string;
  resolution?: string;
  pnl?: LighterPnlRecord[];
};

/**
 * One candle from `GET /api/v1/candles` (compact wire keys: t/o/h/l/c/v).
 */
export type LighterCandle = {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
};

/**
 * Response of `GET /api/v1/candles`.
 */
export type LighterCandlesResponse = {
  code: number;
  message?: string;
  /** Resolution echo (e.g. `15m`). */
  r?: string;
  /** Ascending candle series. */
  c?: LighterCandle[];
};

/**
 * One order from `GET /api/v1/accountActiveOrders`.
 */
export type LighterApiOrder = {
  orderIndex: number;
  clientOrderIndex: number;
  marketIndex: number;
  ownerAccountIndex: number;
  initialBaseAmount: string;
  remainingBaseAmount: string;
  /** Executed base amount; zero remaining does not imply a fill on cancellation. */
  filledBaseAmount?: string;
  filledQuoteAmount?: string;
  clientOrderId?: string;
  /** Venue order nonce, independent of the signing API key transaction nonce. */
  nonce?: number;
  createdAt?: number;
  updatedAt?: number;
  transactionTime?: number;
  price: string;
  isAsk: boolean;
  type: string;
  timeInForce: string;
  reduceOnly: number | boolean;
  status: string;
  orderExpiry: number;
  /** Unix seconds from order endpoints, unlike millisecond trade timestamps. */
  timestamp: number;
  /**
   * Trigger level for stop-loss/take-profit orders. Note `price` on a
   * trigger order is the ±5% protection EXECUTION price, not this level.
   */
  triggerPrice?: string;
  /** Venue string order id (linkage fields reference this form). */
  orderId?: string;
  /** OCO/linkage: parent order references. */
  parentOrderIndex?: number;
  parentOrderId?: string;
  /** OCO linkage: the sibling this order auto-cancels when it fires. */
  toCancelOrderId0?: string;
  toTriggerOrderId0?: string;
  toTriggerOrderId1?: string;
};

/** Edit-only reader preserves venue int64 identities instead of rounding them. */
export type LighterEditableOrder = Omit<
  LighterApiOrder,
  'orderIndex' | 'parentOrderIndex'
> & {
  orderIndex: number | string;
  parentOrderIndex?: number | string;
};

export type LighterEditableOrdersResponse = {
  code: number;
  message?: string;
  orders: LighterEditableOrder[];
};

/**
 * Response of `GET /api/v1/accountActiveOrders`.
 */
export type LighterActiveOrdersResponse = {
  code: number;
  message?: string;
  orders: LighterApiOrder[];
};

/**
 * Response of `GET /api/v1/accountInactiveOrders` (historical order
 * lifecycle: filled / canceled orders, newest first, cursor-paged).
 */
export type LighterInactiveOrdersResponse = {
  code: number;
  message?: string;
  nextCursor?: string;
  orders: LighterApiOrder[];
};

/**
 * One entry of `GET /api/v1/deposit/history` (camelized).
 */
export type LighterDepositHistoryItem = {
  id: string;
  assetId: number;
  amount: string;
  timestamp: number;
  status: string;
  l1TxHash: string;
};

/**
 * Response of `GET /api/v1/deposit/history`.
 */
export type LighterDepositHistoryResponse = {
  code: number;
  message?: string;
  deposits: LighterDepositHistoryItem[];
  cursor?: string;
};

/**
 * One entry of `GET /api/v1/withdraw/history` (camelized).
 */
export type LighterWithdrawHistoryItem = {
  id: string;
  assetId: number;
  amount: string;
  timestamp: number;
  status: string;
  type: string;
  l1TxHash: string;
};

/**
 * Response of `GET /api/v1/withdraw/history`.
 */
export type LighterWithdrawHistoryResponse = {
  code: number;
  message?: string;
  withdraws: LighterWithdrawHistoryItem[];
  cursor?: string;
};

export type LighterTransferType = 'L2TransferInflow' | 'L2TransferOutflow';

/**
 * One entry of `GET /api/v1/transfer/history` (camelized).
 */
export type LighterTransferHistoryItem = {
  id: string;
  assetId: number;
  amount: string;
  fee: string;
  timestamp: number;
  type: LighterTransferType;
  fromL1Address: string;
  toL1Address: string;
  fromAccountIndex: number;
  toAccountIndex: number;
  txHash: string;
};

/**
 * Response of `GET /api/v1/transfer/history`.
 */
export type LighterTransferHistoryResponse = {
  code: number;
  message?: string;
  transfers: LighterTransferHistoryItem[];
  cursor?: string;
};

/** Public native book rows; individual orders permit exact own-order subtraction. */
export type LighterBookOrder = {
  orderIndex: number;
  orderId: string;
  ownerAccountIndex: number;
  initialBaseAmount: string;
  remainingBaseAmount: string;
  price: string;
  orderExpiry: number;
  transactionTime: number;
};

export type LighterOrderBookOrdersResponse = {
  code: number;
  totalBids: number;
  totalAsks: number;
  bids: LighterBookOrder[];
  asks: LighterBookOrder[];
};
