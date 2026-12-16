export { BridgeController } from './bridge-controller.js';

export {
  AdvancedOrderMetricsEventName,
  BatchSellMetricsEventName,
  UnifiedSwapBridgeEventName,
  ADVANCED_ORDER_EVENT_CATEGORY,
  BATCH_SELL_EVENT_CATEGORY,
  UNIFIED_SWAP_BRIDGE_EVENT_CATEGORY,
  BatchSellMetricsLocation,
  InputAmountPreset,
  MetaMetricsSwapsEventSource,
  PollingStatus,
  FailurePhase,
  SwapBridgeErrorCode,
  MoneyAccountAction,
} from './utils/metrics/constants.js';

export type { BridgeControllerMetricsEventName } from './utils/metrics/constants.js';
export type { BridgeControllerMetricsLocation } from './utils/metrics/constants.js';
export type { BridgeControllerPublishedEventName } from './utils/metrics/constants.js';

export type {
  AccountHardwareType,
  RequiredEventContextFromClient,
  CrossChainSwapsEventProperties,
  TradeData,
  RequestParams,
  RequestMetadata,
  TxStatusData,
  QuoteFetchData,
  InputPrimaryDenominationData,
  HashPresenceData,
  FailureTelemetryData,
  HashPresenceProperties,
  FailureTelemetryProperties,
} from './utils/metrics/types.js';

export type { QuoteWarning } from './utils/quote-warnings/types.js';
export { hasSufficientGasForQuote } from './utils/quote-warnings/insufficient-gas-for-quote.js';
export { hasNetworkFee } from './utils/quote-warnings/network-fee-unavailable.js';

export {
  getAccountHardwareType,
  formatProviderLabel,
  getRequestParams,
  getSwapType,
  isHardwareWallet,
  isCustomSlippage,
  getQuotesReceivedProperties,
} from './utils/metrics/properties.js';

export { getQuoteFetchErrorCode } from './utils/metrics/failure-telemetry.js';

export type {
  ChainConfiguration,
  L1GasFees,
  NonEvmFees,
  GasMultiplierByChainId,
  FeatureFlagResponse,
  GenericQuoteRequest,
  BatchSellTradesResponse,
  GaslessProperties,
  SimulatedGasFeeLimits,
  Step,
  RefuelData,
  FeeData,
  Intent,
  IntentOrderLike,
  BridgeControllerState,
  InputPrimaryDenomination,
  BridgeControllerAction,
  BridgeControllerActions,
  BridgeControllerEvents,
  BridgeControllerMessenger,
  FeatureFlagsPlatformConfig,
  TxFeeGasLimits,
  TokenFeature,
  QuoteStreamCompleteData,
  BridgeControllerGetStateAction,
  BridgeControllerStateChangeEvent,
  DeepPartial,
  SwapTraceRequest,
  SwapTraceFunction,
  SwapRelatedTraceName,
} from './types.js';

export {
  type QuoteMetadata,
  type TokenAmountValues,
  QuoteMetadataMigrationPhase,
} from './utils/quote-metadata/types.js';
export {
  validateQuoteResponseV1,
  QuoteResponseSchemaV1,
  type QuoteResponseV1,
} from './validators/quote-response-v1.js';
export { mergeQuoteMetadata } from './utils/quote-metadata/merge.js';

export {
  AssetType,
  SortOrder,
  ChainId,
  RequestStatus,
  StatusTypes,
} from './types.js';

export type {
  BridgeControllerUpdateBridgeQuoteRequestParamsAction,
  BridgeControllerFetchQuotesAction,
  BridgeControllerStopPollingForQuotesAction,
  BridgeControllerSetLocationAction,
  BridgeControllerGetLocationAction,
  BridgeControllerSetInputPrimaryDenominationAction,
  BridgeControllerResetStateAction,
  BridgeControllerSetChainIntervalLengthAction,
  BridgeControllerTrackUnifiedSwapBridgeEventAction,
  BridgeControllerUpdateBatchSellTradesAction,
} from './bridge-controller-method-action-types.js';

export { AbortReason } from './utils/metrics/constants.js';

export type {
  TxData,
  BitcoinTradeData,
  TronTradeData,
  StellarTradeData,
  XrplTradeData,
  Trade,
} from './validators/trade.js';
export {
  isBitcoinTrade,
  isTronTrade,
  isEvmTxData,
  isStellarTrade,
  isXrplTrade,
} from './validators/trade.js';
export {
  validateQuoteResponse,
  type QuoteResponse,
  isQuoteResponseV2,
} from './validators/quote-response.js';
export type { Quote } from './validators/quote.js';
export { FeeType, DiscountType } from './validators/quote.js';
export { ActionTypes } from './validators/step.js';
export { toQuoteResponseV1 } from './coercers/quote-response-v2-to-v1.js';
export { toQuoteResponseV2 } from './coercers/quote-response-v1-to-v2.js';

export { toQuoteMetadataV1 } from './utils/quote-metadata/to-quote-metadata-v1.js';
export { toQuoteMetadataV2 } from './utils/quote-metadata/to-quote-metadata-v2.js';

export {
  sumAmounts,
  calcAtomicTokenAmount,
  calcNormalizedTokenAmount,
} from './utils/number-formatters.js';
export { assetIdsMatch } from './utils/assets.js';

export {
  validateQuoteStreamComplete,
  QuoteStreamCompleteReason,
} from './validators/quote-stream-complete.js';
export { BatchSellTransactionType } from './validators/batch-sell.js';
export {
  AmountsAndAssetSchema,
  type AmountsAndAsset,
} from './validators/amount-and-asset.js';
export { TokenFeatureType } from './validators/token-feature.js';
export type {
  BridgeAsset,
  BridgeAssetV2,
  MinimalAsset,
} from './validators/bridge-asset.js';
export {
  BridgeAssetSchema,
  validateBridgeAsset,
  validateBridgeAssetV2,
  MinimalAssetSchema,
  BridgeAssetV2Schema,
  BridgeAssetSecurityDataType,
} from './validators/bridge-asset.js';
export { FeatureId } from './validators/feature-flags.js';
export { toBridgeAssetV2 } from './coercers/quote-response-v1-to-v2.js';

export {
  ALLOWED_BRIDGE_CHAIN_IDS,
  BridgeClientId,
  BRIDGE_CONTROLLER_NAME,
  BRIDGE_QUOTE_MAX_ETA_SECONDS,
  BRIDGE_QUOTE_MAX_RETURN_DIFFERENCE_PERCENTAGE,
  BRIDGE_PREFERRED_GAS_ESTIMATE,
  BRIDGE_MM_FEE_RATE,
  REFRESH_INTERVAL_MS,
  DEFAULT_MAX_REFRESH_COUNT,
  DEFAULT_BRIDGE_CONTROLLER_STATE,
  METABRIDGE_CHAIN_TO_ADDRESS_MAP,
  BRIDGE_DEV_API_BASE_URL,
  BRIDGE_UAT_API_BASE_URL,
  BRIDGE_PROD_API_BASE_URL,
} from './constants/bridge.js';

export type { AllowedBridgeChainIds } from './constants/bridge.js';

export {
  /**
   * @deprecated This type should not be used. Use {@link BridgeAsset} instead.
   */
  type SwapsTokenObject,
  /**
   * @deprecated This map should not be used. Use getNativeAssetForChainId" } instead.
   */
  SWAPS_CHAINID_DEFAULT_TOKEN_MAP,
} from './constants/tokens.js';

export {
  SWAPS_API_V2_BASE_URL,
  SWAPS_CONTRACT_ADDRESSES,
  SWAPS_WRAPPED_TOKENS_ADDRESSES,
  ALLOWED_CONTRACT_ADDRESSES,
} from './constants/swaps.js';

export {
  MetricsActionType,
  MetricsSwapType,
} from './utils/metrics/constants.js';

export {
  isEthUsdt,
  isNativeAddress,
  isSolanaChainId,
  isBitcoinChainId,
  isTronChainId,
  isStellarChainId,
  isXrplChainId,
  isNonEvmChainId,
  getNativeAssetForChainId,
  getDefaultBridgeControllerState,
  isCrossChain,
} from './utils/bridge.js';

export {
  isValidQuoteRequest,
  isValidBatchSellQuoteRequest,
} from './validators/quote-request.js';

export {
  calcSlippagePercentage,
  calcQuoteMetadata,
} from './utils/quote-metadata/calculators.js';

export { calcLatestSrcBalance } from './utils/balance.js';

export {
  fetchBridgeTokens,
  getClientHeaders,
  fetchBridgeQuoteStream,
} from './utils/fetch.js';

export { appendFeesToQuotes } from './utils/quote-fees.js';

export {
  formatChainIdToCaip,
  formatChainIdToHex,
  formatAddressToCaipReference,
  formatAddressToAssetId,
  formatChainIdToDec,
} from './utils/caip-formatters.js';

export { extractTradeData } from './utils/trade-utils.js';

export {
  selectBridgeQuotes,
  selectBatchSellQuotes,
  selectBatchSellTrades,
  selectDefaultSlippagePercentage,
  type BridgeAppState,
  selectExchangeRateByAssetId,
  selectIsQuoteExpired,
  selectBridgeFeatureFlags,
  selectMinimumBalanceForRentExemptionInSOL,
  selectTokenWarnings,
} from './selectors.js';

export {
  BRIDGE_FEATURE_ID_TO_FEATURE_TAG,
  TraceFeatureTag as SwapFeatureTag,
} from './constants/traces.js';

export { DEFAULT_FEATURE_FLAG_CONFIG } from './constants/bridge.js';

export {
  getBridgeFeatureFlags,
  getQuoteRefreshRate,
} from './utils/feature-flags.js';

export { BRIDGE_DEFAULT_SLIPPAGE } from './utils/slippage.js';

export {
  isValidSwapsContractAddress,
  getSwapsContractAddress,
  fetchTokens,
  type SwapsToken,
} from './utils/swaps.js';

export { getAccountByAddress } from './utils/controllers/accounts.js';
export { getFeatureFlags } from './utils/controllers/remote-feature-flags.js';
