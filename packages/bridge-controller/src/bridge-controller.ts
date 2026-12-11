/* eslint-disable @typescript-eslint/explicit-function-return-type */
import { BigNumber } from '@ethersproject/bignumber';
import { Contract } from '@ethersproject/contracts';
import { Web3Provider } from '@ethersproject/providers';
import type { StateMetadata } from '@metamask/base-controller';
import type { InternalAccount } from '@metamask/keyring-internal-api';
import { abiERC20 } from '@metamask/metamask-eth-abis';
import { StaticIntervalPollingController } from '@metamask/polling-controller';
import type { TransactionController } from '@metamask/transaction-controller';
import type { CaipAssetType } from '@metamask/utils';
import { v4 as uuid } from 'uuid';

import { toQuoteResponseV2 } from './coercers/quote-response-v1-to-v2.js';
import type { BridgeClientId } from './constants/bridge.js';
import {
  BRIDGE_CONTROLLER_NAME,
  BRIDGE_PROD_API_BASE_URL,
  DEFAULT_BRIDGE_CONTROLLER_STATE,
  METABRIDGE_ETHEREUM_ADDRESS,
  REFRESH_INTERVAL_MS,
} from './constants/bridge.js';
import { CHAIN_IDS } from './constants/chains.js';
import { SWAPS_CONTRACT_ADDRESSES } from './constants/swaps.js';
import {
  BRIDGE_FEATURE_ID_TO_FEATURE_TAG,
  TraceName,
} from './constants/traces.js';
import type { SwapTraceFunction } from './index.js';
import { RequestStatus } from './types.js';
import type {
  L1GasFees,
  GenericQuoteRequest,
  NonEvmFees,
  QuoteRequest,
  BridgeControllerState,
  BridgeControllerMessenger,
  FetchFunction,
  InputPrimaryDenomination,
  SwapTraceRequest,
} from './types.js';
import { getAssetIdsForToken, toExchangeRates } from './utils/assets.js';
import { hasSufficientBalance } from './utils/balance.js';
import {
  getDefaultBridgeControllerState,
  isCrossChain,
  isEthUsdt,
  isNonEvmChainId,
  isSolanaChainId,
} from './utils/bridge.js';
import {
  formatAddressToCaipReference,
  formatChainIdToCaip,
  formatChainIdToHex,
} from './utils/caip-formatters.js';
import { getAccountByAddress } from './utils/controllers/accounts.js';
import { getNetworkClientByChainId } from './utils/controllers/network.js';
import {
  getBridgeFeatureFlags,
  getQuoteRefreshRate,
  hasMinimumRequiredVersion,
} from './utils/feature-flags.js';
import {
  fetchAssetPrices,
  fetchBridgeQuotes,
  fetchBridgeQuoteStream,
  fetchBatchSellTrades,
} from './utils/fetch.js';
import {
  AdvancedOrderMetricsEventName,
  AbortReason,
  BatchSellMetricsEventName,
  FailurePhase,
  MetaMetricsSwapsEventSource,
  MetricsActionType,
  SwapBridgeErrorCode,
  UnifiedSwapBridgeEventName,
} from './utils/metrics/constants.js';
import type {
  BridgeControllerMetricsEventName,
  BridgeControllerMetricsLocation,
  BridgeControllerPublishedEventName,
} from './utils/metrics/constants.js';
import { getQuoteFetchErrorCode } from './utils/metrics/failure-telemetry.js';
import {
  formatProviderLabel,
  getAccountHardwareType,
  getRequestParams,
  getSwapType,
  getSwapTypeFromQuote,
  isCustomSlippage,
  toInputChangedPropertyKey,
  toInputChangedPropertyValue,
} from './utils/metrics/properties.js';
import type {
  EventContextFromClient,
  QuoteFetchData,
  RequestMetadata,
  RequiredEventContextFromClient,
  SourceEventName,
} from './utils/metrics/types.js';
import type { CrossChainSwapsEventProperties } from './utils/metrics/types.js';
import { appendFeesToQuotes } from './utils/quote-fees.js';
import { getMinimumBalanceForRentExemptionInLamports } from './utils/snaps.js';
import { sortQuotes } from './utils/sort-quotes.js';
import { FeatureId } from './validators/feature-flags.js';
import {
  isValidQuoteRequest,
  isValidBatchSellQuoteRequest,
} from './validators/quote-request.js';
import type { QuoteResponseV1 } from './validators/quote-response-v1.js';
import type { QuoteResponse } from './validators/quote-response.js';

const metadata: StateMetadata<BridgeControllerState> = {
  quoteRequest: {
    includeInStateLogs: true,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  quotes: {
    includeInStateLogs: true,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  quotesInitialLoadTime: {
    includeInStateLogs: true,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  quotesLastFetched: {
    includeInStateLogs: true,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  quotesLoadingStatus: {
    includeInStateLogs: true,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  quoteFetchError: {
    includeInStateLogs: true,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  quotesRefreshCount: {
    includeInStateLogs: true,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  assetExchangeRates: {
    includeInStateLogs: true,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  minimumBalanceForRentExemptionInLamports: {
    includeInStateLogs: true,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  tokenWarnings: {
    includeInStateLogs: true,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  tokenSecurityTypeDestination: {
    includeInStateLogs: true,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  inputPrimaryDenomination: {
    includeInStateLogs: true,
    persist: true,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  quoteStreamComplete: {
    includeInStateLogs: true,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  batchSellTrades: {
    includeInStateLogs: true,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
  batchSellTradesLoadingStatus: {
    includeInStateLogs: true,
    persist: false,
    includeInDebugSnapshot: false,
    usedInUi: true,
  },
};

/**
 * The input to start polling for the {@link BridgeController}
 *
 * @param updatedQuoteRequest - The updated quote request
 * @param context - The context contains properties that can't be populated by the
 * controller and need to be provided by the client for analytics
 */
type BridgePollingInput = {
  quoteRequests: GenericQuoteRequest[];
  context: RequiredEventContextFromClient[UnifiedSwapBridgeEventName.QuotesError] &
    RequiredEventContextFromClient[UnifiedSwapBridgeEventName.QuotesRequested];
};

const PAYLOAD_EVENT_NAMES: Partial<
  Record<BridgeControllerPublishedEventName, BridgeControllerMetricsEventName>
> = {
  [AdvancedOrderMetricsEventName.QuotesRequested]:
    UnifiedSwapBridgeEventName.QuotesRequested,
  [AdvancedOrderMetricsEventName.QuotesReceived]:
    UnifiedSwapBridgeEventName.QuotesReceived,
};

const getPayloadEventName = <
  EventName extends BridgeControllerPublishedEventName,
>(
  eventName: EventName,
): SourceEventName<EventName> => {
  return (PAYLOAD_EVENT_NAMES[eventName] ??
    eventName) as SourceEventName<EventName>;
};

const isAdvancedOrderFeatureId = (featureId: FeatureId): boolean =>
  featureId === FeatureId.LIMIT_ORDER ||
  featureId === FeatureId.RECURRING_ORDER;

type QuoteTraceResult = 'success' | 'cancelled' | 'no_quotes' | 'error';

const QUOTE_ABORT_REASONS = new Set<string>(Object.values(AbortReason));

const isExpectedQuoteAbort = (
  error: unknown,
  signal?: AbortSignal,
): boolean => {
  if (signal?.aborted) {
    return true;
  }

  if (QUOTE_ABORT_REASONS.has(String(error))) {
    return true;
  }

  const errorText =
    error instanceof Error ? `${error.name} ${error.message}` : String(error);

  return (
    errorText.includes('AbortError') ||
    errorText.includes('FetchRequestCanceledException')
  );
};

const MESSENGER_EXPOSED_METHODS = [
  'updateBridgeQuoteRequestParams',
  'fetchQuotes',
  'updateBatchSellTrades',
  'stopPollingForQuotes',
  'setLocation',
  'getLocation',
  'setInputPrimaryDenomination',
  'resetState',
  'setChainIntervalLength',
  'trackUnifiedSwapBridgeEvent',
] as const;

export class BridgeController extends StaticIntervalPollingController<BridgePollingInput>()<
  typeof BRIDGE_CONTROLLER_NAME,
  BridgeControllerState,
  BridgeControllerMessenger
> {
  #abortController: AbortController | undefined;

  #batchSellTradesAbortController: AbortController | undefined;

  #quotesFirstFetched: number | undefined;

  /**
   * Stores the location/entry point from which the user initiated the swap or bridge flow.
   * Set via setLocation() before navigating to the swap/bridge flow.
   * Used as default for all subsequent internal events.
   */
  #location: BridgeControllerMetricsLocation =
    MetaMetricsSwapsEventSource.Unknown;

  readonly #clientId: BridgeClientId;

  readonly #clientVersion: string;

  readonly #getLayer1GasFee: typeof TransactionController.prototype.getLayer1GasFee;

  readonly #fetchFn: FetchFunction;

  readonly #trackMetaMetricsFn: <
    EventName extends BridgeControllerPublishedEventName,
  >(
    eventName: EventName,
    properties: CrossChainSwapsEventProperties<EventName>,
  ) => void;

  readonly #trace: SwapTraceFunction<TraceName>;

  readonly #config: {
    customBridgeApiBaseUrl?: string;
  };

  /**
   * Returns whether to use AssetsController for exchange rates.
   * Set via constructor option getUseAssetsControllerForRates; defaults to false.
   *
   * @returns True when exchange rates should be read from AssetsController:getExchangeRatesForBridge.
   */
  readonly #getUseAssetsControllerForRates: () => boolean;

  readonly #getShouldYieldAfterFirstQuote?: () => boolean;
  readonly #getShouldFetchFirstQuoteImmediately?: () => boolean;

  readonly #getShouldSendRequestFirst?: () => boolean;

  #initialFetch?: Promise<void>;

  #pendingInputChangedEvents?: () => void;

  constructor({
    messenger,
    state,
    clientId,
    clientVersion,
    getLayer1GasFee,
    fetchFn,
    config,
    trackMetaMetricsFn,
    traceFn,
    getUseAssetsControllerForRates,
    getShouldYieldAfterFirstQuote,
    getShouldFetchFirstQuoteImmediately,
    getShouldSendRequestFirst,
  }: {
    messenger: BridgeControllerMessenger;
    state?: Partial<BridgeControllerState>;
    clientId: BridgeClientId;
    clientVersion: string;
    getLayer1GasFee: typeof TransactionController.prototype.getLayer1GasFee;
    fetchFn: FetchFunction;
    config?: {
      customBridgeApiBaseUrl?: string;
    };
    trackMetaMetricsFn: <EventName extends BridgeControllerPublishedEventName>(
      eventName: EventName,
      properties: CrossChainSwapsEventProperties<EventName>,
    ) => void;
    traceFn: SwapTraceFunction<TraceName>;
    /**
     * When provided, called to determine whether to use AssetsController for exchange rates.
     * When true, rates are read from AssetsController:getExchangeRatesForBridge instead of
     * MultichainAssetsRatesController, TokenRatesController, and CurrencyRateController.
     */
    getUseAssetsControllerForRates?: () => boolean;
    /**
     * When it returns true, the quote stream yields one macrotask after the first quote is written to state.
     */
    getShouldYieldAfterFirstQuote?: () => boolean;
    /** When it returns true, the first quote fetch starts without waiting for the first poll. */
    getShouldFetchFirstQuoteImmediately?: () => boolean;
    /**
     * When it returns true, the quote stream request is sent before the InputChanged and QuotesRequested
     * events, the exchange rate fetch and the loading state update.
     */
    getShouldSendRequestFirst?: () => boolean;
  }) {
    super({
      name: BRIDGE_CONTROLLER_NAME,
      metadata,
      messenger,
      state: {
        ...getDefaultBridgeControllerState(),
        ...state,
      },
    });

    this.setIntervalLength(REFRESH_INTERVAL_MS);

    this.#abortController = new AbortController();
    this.#getLayer1GasFee = getLayer1GasFee;
    this.#clientId = clientId;
    this.#clientVersion = clientVersion;
    this.#fetchFn = fetchFn;
    this.#trackMetaMetricsFn = trackMetaMetricsFn;
    this.#config = config ?? {};
    this.#trace = traceFn;
    this.#getUseAssetsControllerForRates =
      getUseAssetsControllerForRates ?? (() => false);
    this.#getShouldYieldAfterFirstQuote = getShouldYieldAfterFirstQuote;
    this.#getShouldFetchFirstQuoteImmediately =
      getShouldFetchFirstQuoteImmediately;
    this.#getShouldSendRequestFirst = getShouldSendRequestFirst;

    this.messenger.registerMethodActionHandlers(
      this,
      MESSENGER_EXPOSED_METHODS,
    );
  }

  _executePoll = async (pollingInput: BridgePollingInput) => {
    const initialFetch = this.#initialFetch;
    this.#initialFetch = undefined;
    await (initialFetch ?? this.#fetchBridgeQuotes(pollingInput));
  };

  /**
   * Updates the quote request at the specified index with the given parameters, then starts
   * polling for quotes.
   *
   * @param paramsToUpdate - The parameters to update in the quote request at the specified index
   * @param context - metrics context
   * @param quoteRequestIndex - The index of the quote request to update
   * @param quoteRequestCount - The number of quote requests in the UI
   */
  updateBridgeQuoteRequestParams = async (
    paramsToUpdate: Partial<GenericQuoteRequest> & {
      walletAddress: GenericQuoteRequest['walletAddress'];
    },
    context: BridgePollingInput['context'],
    quoteRequestIndex: number = 0,
    quoteRequestCount: number = 1,
  ) => {
    // Guard against updating a quote request that doesn't exist
    if (quoteRequestIndex >= quoteRequestCount) {
      return;
    }
    const shouldSendRequestFirst = this.#getShouldSendRequestFirst?.();
    const previousQuoteRequest = this.state.quoteRequest[quoteRequestIndex];
    if (!shouldSendRequestFirst) {
      this.#trackInputChangedEvents(
        paramsToUpdate,
        context.feature_id,
        quoteRequestIndex,
      );
    }
    this.resetState(AbortReason.QuoteRequestUpdated, quoteRequestIndex);
    if (shouldSendRequestFirst) {
      this.#pendingInputChangedEvents = () =>
        this.#trackInputChangedEvents(
          paramsToUpdate,
          context.feature_id,
          quoteRequestIndex,
          previousQuoteRequest,
        );
    }
    this.update((state) => {
      // Update only the specified quote request and keep the rest of the quote requests unchanged
      state.quoteRequest = state.quoteRequest
        .slice(0, quoteRequestIndex)
        .concat({
          ...DEFAULT_BRIDGE_CONTROLLER_STATE.quoteRequest[0],
          ...paramsToUpdate,
        })
        .concat(
          state.quoteRequest.slice(quoteRequestIndex + 1, quoteRequestCount),
        );
      state.tokenSecurityTypeDestination =
        context.token_security_type_destination ?? null;
    });

    // BatchSell and Unified swaps both use the same polling logic so both validations should pass
    if (
      isValidQuoteRequest(paramsToUpdate) &&
      isValidBatchSellQuoteRequest(this.state.quoteRequest)
    ) {
      this.#quotesFirstFetched = Date.now();
      // Update the insufficientBal and resetApproval params for the quote request
      const quoteWithInsufficientBalAndResetApproval =
        await this.#appendInsufficientBalAndResetApproval(paramsToUpdate);
      this.update((state) => {
        state.quoteRequest[quoteRequestIndex] =
          quoteWithInsufficientBalAndResetApproval;
      });

      // Set refresh rate based on the source chain before starting polling
      this.setChainIntervalLength();
      const pollingInput = { quoteRequests: this.state.quoteRequest, context };
      this.startPolling(pollingInput);
      if (this.#getShouldFetchFirstQuoteImmediately?.()) {
        this.#initialFetch = this.#fetchBridgeQuotes(pollingInput).catch(
          console.error,
        );
      }
    } else {
      this.#flushPendingInputChangedEvents();
    }
  };

  /**
   * Fetches quotes for specified request without updating the controller state
   * This method does not start polling for quotes and does not emit UnifiedSwapBridge events
   *
   * @param quoteRequest - The parameters for quote requests to fetch
   * @param featureId - The feature ID that maps to quoteParam overrides from LD
   * @param abortSignal - The abort signal to cancel all the requests
   * @returns A list of validated quotes
   */
  fetchQuotes = async (
    quoteRequest: GenericQuoteRequest,
    featureId: FeatureId,
    abortSignal: AbortSignal | null = null,
  ): Promise<(QuoteResponseV1 & L1GasFees & NonEvmFees)[]> => {
    const bridgeFeatureFlags = getBridgeFeatureFlags(this.messenger);
    const jwt = await this.#getJwt();
    // If featureId is specified, retrieve the quoteRequestOverrides for that featureId
    const quoteRequestOverrides = featureId
      ? bridgeFeatureFlags.quoteRequestOverrides?.[featureId]
      : undefined;
    const resetApproval = await this.#shouldResetApproval(quoteRequest);

    // If quoteRequestOverrides is specified, merge it with the quoteRequest
    const { quotes: baseQuotes, validationFailures } = await fetchBridgeQuotes(
      quoteRequestOverrides
        ? { ...quoteRequest, ...quoteRequestOverrides, resetApproval }
        : { ...quoteRequest, resetApproval },
      abortSignal,
      this.#clientId,
      jwt,
      this.#fetchFn,
      this.#config.customBridgeApiBaseUrl ?? BRIDGE_PROD_API_BASE_URL,
      featureId,
      this.#clientVersion,
    );

    this.#trackQuoteValidationFailures(validationFailures, featureId);
    const srcChainIds = Array.from(
      new Set(baseQuotes.map((quote) => quote.quote.srcChainId)),
    ).filter(Boolean);

    const quotesWithFees =
      srcChainIds.length > 1 || srcChainIds.length === 0
        ? // Don't append fees if there are multiple srcChainIds
          baseQuotes
        : await appendFeesToQuotes(
            formatChainIdToCaip(srcChainIds[0]),
            baseQuotes,
            this.messenger,
            this.#getLayer1GasFee,
            this.#getMultichainSelectedAccount(quoteRequest.walletAddress),
          );

    return sortQuotes(quotesWithFees, featureId);
  };

  /**
   * Fetches gasless transaction data and fees for BatchSell quotes.
   * To use this in the clients, add a listener for the recommendedQuotes and call
   * this handler whenever they change.
   *
   * @param quotes - The quotes to fetch the gasless transaction data and fees for
   * @param stxEnabled - Flag to estimate gas cost more precisely for the batch sell feature.
   */
  updateBatchSellTrades = async (
    quotes: (QuoteResponse | null)[],
    stxEnabled: boolean,
  ): Promise<void> => {
    this.#batchSellTradesAbortController?.abort(
      AbortReason.GaslessTxBatchFetched,
    );
    this.#batchSellTradesAbortController = new AbortController();

    this.update((state) => {
      // Set loading status again if recommended quotes are re-ordered
      state.batchSellTradesLoadingStatus = RequestStatus.LOADING;
    });

    try {
      const batchSellTradesResponse = await fetchBatchSellTrades(
        quotes,
        stxEnabled,
        this.#batchSellTradesAbortController.signal,
        this.#clientId,
        await this.#getJwt(),
        this.#fetchFn,
        this.#config.customBridgeApiBaseUrl ?? BRIDGE_PROD_API_BASE_URL,
        this.#clientVersion,
      );

      this.update((state) => {
        state.batchSellTrades = batchSellTradesResponse;
        state.batchSellTradesLoadingStatus = RequestStatus.FETCHED;
      });

      // TODO if fee.asset.assetId is not in exchange rates, fetch the exchange rate and update the state
    } catch (error) {
      // Ignore abort errors
      if (
        (error as Error).toString().includes('AbortError') ||
        (error as Error).toString().includes('FetchRequestCanceledException') ||
        [
          AbortReason.ResetState,
          AbortReason.NewQuoteRequest,
          AbortReason.QuoteRequestUpdated,
          AbortReason.TransactionSubmitted,
          AbortReason.GaslessTxBatchFetched,
        ].includes(error as AbortReason)
      ) {
        // Exit the function early to prevent other state updates
        return;
      }

      this.update((state) => {
        // Reset the batch sell trades if the fetch fails to avoid showing stale data
        state.batchSellTrades = DEFAULT_BRIDGE_CONTROLLER_STATE.batchSellTrades;
        // Update loading status
        state.batchSellTradesLoadingStatus = RequestStatus.ERROR;
      });
      console.log(`Failed to fetch batch sell trades`, error);
    }
  };

  readonly #trackQuoteValidationFailures = (
    validationFailures: string[],
    featureId: FeatureId,
  ) => {
    if (validationFailures.length === 0) {
      return;
    }
    this.trackUnifiedSwapBridgeEvent(
      UnifiedSwapBridgeEventName.QuotesValidationFailed,
      {
        feature_id: featureId,
        failures: validationFailures,
        location: this.#location,
      },
    );
  };

  /**
   * Fetches the exchange rates for the assets in the quote request if they are not already in the state
   * In addition to the selected tokens, this also fetches the native asset for the source and destination chains
   *
   * @param quoteRequests - The quote requests to fetch the exchange rates for
   */
  readonly #fetchAssetExchangeRates = async (
    quoteRequests: GenericQuoteRequest[],
  ) => {
    // Get unique assetIds for all quote requests
    const assetIds = new Set<CaipAssetType>(
      quoteRequests.flatMap((quoteRequest) =>
        [
          getAssetIdsForToken(
            quoteRequest.srcTokenAddress,
            quoteRequest.srcChainId,
          ),
          getAssetIdsForToken(
            quoteRequest.destTokenAddress,
            quoteRequest.destChainId,
          ),
        ].flat(),
      ),
    );

    const currency = this.#getUseAssetsControllerForRates()
      ? this.messenger.call('AssetsController:getExchangeRatesForBridge')
          .currentCurrency
      : this.messenger.call('CurrencyRateController:getState').currentCurrency;

    if (assetIds.size === 0) {
      return;
    }

    const pricesByAssetId = await fetchAssetPrices({
      assetIds,
      currencies: new Set([currency, 'usd']),
      clientId: this.#clientId,
      clientVersion: this.#clientVersion,
      fetchFn: this.#fetchFn,
      signal: this.#abortController?.signal,
    });
    const exchangeRates = toExchangeRates(currency, pricesByAssetId);
    this.update((state) => {
      state.assetExchangeRates = {
        ...state.assetExchangeRates,
        ...exchangeRates,
      };
    });
  };

  readonly #hasInsufficientBalance = async (
    quoteRequest: GenericQuoteRequest,
  ) => {
    try {
      const srcChainIdInHex = formatChainIdToHex(quoteRequest.srcChainId);
      const provider = getNetworkClientByChainId(
        this.messenger,
        srcChainIdInHex,
      )?.provider;
      const normalizedSrcTokenAddress = formatAddressToCaipReference(
        quoteRequest.srcTokenAddress,
      );

      return !(
        provider &&
        normalizedSrcTokenAddress &&
        quoteRequest.srcTokenAmount &&
        srcChainIdInHex &&
        (await hasSufficientBalance(
          provider,
          quoteRequest.walletAddress,
          normalizedSrcTokenAddress,
          quoteRequest.srcTokenAmount,
          srcChainIdInHex,
        ))
      );
    } catch (error) {
      console.warn('Failed to set insufficientBal', error);
      // Fall back to true so the backend returns quotes
      return true;
    }
  };

  readonly #appendInsufficientBalAndResetApproval = async (
    quoteRequest: GenericQuoteRequest,
  ) => {
    const isSrcChainNonEVM = isNonEvmChainId(quoteRequest.srcChainId);
    const providerConfig = isSrcChainNonEVM
      ? undefined
      : getNetworkClientByChainId(
          this.messenger,
          formatChainIdToHex(quoteRequest.srcChainId),
        )?.configuration;

    let insufficientBal: boolean | undefined;
    let resetApproval: boolean = Boolean(quoteRequest.resetApproval);
    if (isSrcChainNonEVM) {
      // If the source chain is not an EVM network, use value from params
      insufficientBal = quoteRequest.insufficientBal;
    } else if (providerConfig?.rpcUrl?.includes('tenderly')) {
      // If the rpcUrl is a tenderly fork (e2e tests), set insufficientBal=true
      // The bridge-api filters out quotes if the balance on mainnet is insufficient so this override allows quotes to always be returned
      insufficientBal = true;
    } else {
      // Set loading status if RPC calls are made before the quotes are fetched
      this.update((state) => {
        state.quotesLoadingStatus = RequestStatus.LOADING;
      });
      resetApproval = await this.#shouldResetApproval(quoteRequest);
      // Otherwise query the src token balance from the RPC provider
      insufficientBal =
        quoteRequest.insufficientBal ??
        (await this.#hasInsufficientBalance(quoteRequest));
    }

    return {
      ...quoteRequest,
      insufficientBal,
      resetApproval,
    };
  };

  readonly #shouldResetApproval = async (quoteRequest: GenericQuoteRequest) => {
    if (isNonEvmChainId(quoteRequest.srcChainId)) {
      return false;
    }
    try {
      const normalizedSrcTokenAddress = formatAddressToCaipReference(
        quoteRequest.srcTokenAddress,
      );
      if (isEthUsdt(quoteRequest.srcChainId, normalizedSrcTokenAddress)) {
        const allowance = BigNumber.from(
          await this.#getUSDTMainnetAllowance(
            quoteRequest.walletAddress,
            normalizedSrcTokenAddress,
            quoteRequest.destChainId,
          ),
        );
        return allowance.lt(quoteRequest.srcTokenAmount) && allowance.gt(0);
      }
      return false;
    } catch (error) {
      console.warn('Failed to set resetApproval', error);
      // Fall back to true so the backend returns quotes
      return true;
    }
  };

  stopPollingForQuotes = (
    reason?: AbortReason,
    context?: RequiredEventContextFromClient[UnifiedSwapBridgeEventName.QuotesReceived],
  ) => {
    this.stopAllPolling();
    this.#initialFetch = undefined;
    this.#flushPendingInputChangedEvents();
    // If polling is stopped before quotes finish loading, track QuotesReceived
    if (this.state.quotesLoadingStatus === RequestStatus.LOADING && context) {
      this.trackUnifiedSwapBridgeEvent(
        isAdvancedOrderFeatureId(context.feature_id)
          ? AdvancedOrderMetricsEventName.QuotesReceived
          : UnifiedSwapBridgeEventName.QuotesReceived,
        context,
      );
    }
    // Clears quotes list in state
    this.#abortController?.abort(reason);
    this.#batchSellTradesAbortController?.abort(reason);
  };

  /**
   * Sets the location/entry point for the current swap or bridge flow.
   * Call this when the user enters the flow so that all internally-fired
   * events (InputChanged, QuotesRequested, etc.) carry the correct location.
   *
   * @param location - The entry point from which the user initiated the flow
   */
  setLocation = (location: BridgeControllerMetricsLocation) => {
    this.#location = location;
  };

  /**
   * Returns the location/entry point for the current swap or bridge flow.
   *
   * @returns The entry point from which the user initiated the flow
   */
  getLocation = (): BridgeControllerMetricsLocation => {
    return this.#location;
  };

  setInputPrimaryDenomination = (
    inputPrimaryDenomination: InputPrimaryDenomination,
  ) => {
    this.update((state) => {
      state.inputPrimaryDenomination = inputPrimaryDenomination;
    });
  };

  resetState = (
    reason = AbortReason.ResetState,
    quoteRequestIndex: number | null = null,
    context?: RequiredEventContextFromClient[UnifiedSwapBridgeEventName.QuotesReceived],
  ) => {
    this.stopPollingForQuotes(reason, context);
    this.update((state) => {
      // Cannot do direct assignment to state, i.e. state = {... }, need to manually assign each field
      if (quoteRequestIndex === null) {
        // Clear all requests if index is null
        state.quoteRequest = DEFAULT_BRIDGE_CONTROLLER_STATE.quoteRequest;
      } else {
        // Otherwise only clear the specified request
        state.quoteRequest = state.quoteRequest
          .slice(0, quoteRequestIndex)
          .concat(DEFAULT_BRIDGE_CONTROLLER_STATE.quoteRequest[0])
          .concat(state.quoteRequest.slice(quoteRequestIndex + 1));
      }
      state.quotesInitialLoadTime =
        DEFAULT_BRIDGE_CONTROLLER_STATE.quotesInitialLoadTime;
      state.quotes = DEFAULT_BRIDGE_CONTROLLER_STATE.quotes;
      state.quotesLastFetched =
        DEFAULT_BRIDGE_CONTROLLER_STATE.quotesLastFetched;
      state.quotesLoadingStatus =
        DEFAULT_BRIDGE_CONTROLLER_STATE.quotesLoadingStatus;
      state.quoteFetchError = DEFAULT_BRIDGE_CONTROLLER_STATE.quoteFetchError;
      state.quotesRefreshCount =
        DEFAULT_BRIDGE_CONTROLLER_STATE.quotesRefreshCount;
      state.assetExchangeRates =
        DEFAULT_BRIDGE_CONTROLLER_STATE.assetExchangeRates;
      state.minimumBalanceForRentExemptionInLamports =
        DEFAULT_BRIDGE_CONTROLLER_STATE.minimumBalanceForRentExemptionInLamports;
      state.tokenWarnings = DEFAULT_BRIDGE_CONTROLLER_STATE.tokenWarnings;
      state.tokenSecurityTypeDestination =
        DEFAULT_BRIDGE_CONTROLLER_STATE.tokenSecurityTypeDestination;
      state.quoteStreamComplete =
        DEFAULT_BRIDGE_CONTROLLER_STATE.quoteStreamComplete;
      state.batchSellTrades = DEFAULT_BRIDGE_CONTROLLER_STATE.batchSellTrades;
      state.batchSellTradesLoadingStatus =
        DEFAULT_BRIDGE_CONTROLLER_STATE.batchSellTradesLoadingStatus;
    });
  };

  /**
   * Sets the interval length based on the source chain
   */
  setChainIntervalLength = () => {
    const { state } = this;
    // Assume that BatchSell quote requests all have the same source chain
    // Use the first one to determine refresh rate
    const { srcChainId } = state.quoteRequest[0];

    this.setIntervalLength(getQuoteRefreshRate(this.messenger, srcChainId));
  };

  readonly #fetchBridgeQuotes = async ({
    quoteRequests,
    context,
  }: BridgePollingInput) => {
    this.#abortController?.abort(AbortReason.NewQuoteRequest);
    this.#batchSellTradesAbortController?.abort(AbortReason.NewQuoteRequest);

    this.#abortController = new AbortController();
    const quoteTraceStartTime = Date.now();
    const quoteTraceRequestId = uuid();
    const quoteAbortSignal = this.#abortController.signal;

    const runPreRequestWork = () => {
      this.#flushPendingInputChangedEvents();

      this.#fetchAssetExchangeRates(quoteRequests).catch((error) =>
        console.warn('Failed to fetch asset exchange rates', error),
      );

      this.trackUnifiedSwapBridgeEvent(
        isAdvancedOrderFeatureId(context.feature_id)
          ? AdvancedOrderMetricsEventName.QuotesRequested
          : UnifiedSwapBridgeEventName.QuotesRequested,
        context,
      );

      this.update((state) => {
        state.quoteFetchError = DEFAULT_BRIDGE_CONTROLLER_STATE.quoteFetchError;
        state.tokenWarnings = DEFAULT_BRIDGE_CONTROLLER_STATE.tokenWarnings;
        state.quoteStreamComplete =
          DEFAULT_BRIDGE_CONTROLLER_STATE.quoteStreamComplete;
        state.quotesLastFetched = Date.now();
        state.quotesLoadingStatus = RequestStatus.LOADING;
        // Prevent clients from displaying stale batch sell fees
        if (quoteRequests.length > 1) {
          state.batchSellTradesLoadingStatus = RequestStatus.LOADING;
          state.batchSellTrades =
            DEFAULT_BRIDGE_CONTROLLER_STATE.batchSellTrades;
        }
      });
    };

    const { sse, maxRefreshCount } = getBridgeFeatureFlags(this.messenger);
    const shouldStream =
      sse?.enabled &&
      hasMinimumRequiredVersion(this.#clientVersion, sse.minimumVersion);
    const isBatchSellRequest = quoteRequests.length > 1;
    const shouldSendRequestFirst =
      Boolean(this.#getShouldSendRequestFirst?.()) &&
      (Boolean(shouldStream) || isBatchSellRequest);

    if (!shouldSendRequestFirst) {
      runPreRequestWork();
    }

    const jwt = await this.#getJwt();

    const [firstQuoteRequest] = quoteRequests;
    let traceResult: QuoteTraceResult = 'error';
    let traceName: TraceName = TraceName.BatchSellQuotesFetched;
    if (!isBatchSellRequest) {
      traceName = isCrossChain(
        firstQuoteRequest.srcChainId,
        firstQuoteRequest.destChainId,
      )
        ? TraceName.BridgeQuotesFetched
        : TraceName.SwapQuotesFetched;
    }
    const tracedProviders = new Set<string>();
    const traceWithoutImpact = (
      request: Omit<SwapTraceRequest<TraceName>, 'tags'>,
    ) => {
      try {
        this.#trace(
          {
            ...request,
            tags: {
              feature: BRIDGE_FEATURE_ID_TO_FEATURE_TAG[context.feature_id],
            },
          },
          () => undefined,
        );
      } catch {
        // Telemetry failures must not affect quote fetching or state updates.
      }
    };
    const traceProviderFirstResult = (
      providerData: Parameters<typeof formatProviderLabel>[0],
    ) => {
      const provider = formatProviderLabel(providerData);
      if (isBatchSellRequest || tracedProviders.has(provider)) {
        return;
      }
      tracedProviders.add(provider);
      // Provider telemetry must not delay quote processing.
      traceWithoutImpact({
        name: TraceName.QuoteProviderFirstResult,
        startTime: quoteTraceStartTime,
        data: {
          provider,
          feature_id: context.feature_id,
          request_id: quoteTraceRequestId,
          swap_type: getSwapType(
            firstQuoteRequest.srcChainId,
            firstQuoteRequest.destChainId,
          ),
          srcChainId: formatChainIdToCaip(firstQuoteRequest.srcChainId),
          destChainId: formatChainIdToCaip(firstQuoteRequest.destChainId),
          result: 'success',
        },
      });
    };

    try {
      const selectedAccount = this.#getMultichainSelectedAccount(
        firstQuoteRequest.walletAddress,
      );
      // This call is not awaited to prevent blocking quote fetching if the snap takes too long to respond
      // eslint-disable-next-line @typescript-eslint/no-floating-promises
      this.#setMinimumBalanceForRentExemptionInLamports(
        firstQuoteRequest.srcChainId,
        selectedAccount?.metadata?.snap?.id,
      );
      // Use SSE if enabled and return early
      if (shouldStream || isBatchSellRequest) {
        const quoteCountPromise = this.#handleQuoteStreaming({
          quoteRequests,
          featureId: context.feature_id,
          jwt,
          selectedAccount,
          signal: quoteAbortSignal,
          traceProviderFirstResult,
        });
        if (shouldSendRequestFirst && !quoteAbortSignal.aborted) {
          runPreRequestWork();
        }
        const quoteCount = await quoteCountPromise;
        if (quoteAbortSignal.aborted) {
          traceResult = 'cancelled';
          return;
        }
        traceResult = quoteCount > 0 ? 'success' : 'no_quotes';
      } else {
        // Otherwise use regular fetch
        const quotes = await this.fetchQuotes(
          firstQuoteRequest,
          context.feature_id,
          quoteAbortSignal,
        );
        for (const quote of quotes) {
          traceProviderFirstResult(quote.quote);
        }
        this.update((state) => {
          // Set the initial load time if this is the first fetch
          if (
            state.quotesRefreshCount ===
              DEFAULT_BRIDGE_CONTROLLER_STATE.quotesRefreshCount &&
            this.#quotesFirstFetched
          ) {
            state.quotesInitialLoadTime = Date.now() - this.#quotesFirstFetched;
          }
          state.quotes = quotes.map(toQuoteResponseV2);
          state.quotesLoadingStatus = RequestStatus.FETCHED;
        });
        traceResult = quotes.length > 0 ? 'success' : 'no_quotes';
      }
    } catch (error) {
      // Reset the quotes list if the fetch fails to avoid showing stale quotes
      this.update((state) => {
        state.quotes = DEFAULT_BRIDGE_CONTROLLER_STATE.quotes;
      });
      // Ignore abort errors
      if (isExpectedQuoteAbort(error, quoteAbortSignal)) {
        traceResult = 'cancelled';
        // Exit the function early to prevent other state updates
        return;
      }

      // Update loading status and error message
      this.update((state) => {
        // The error object reference is not guaranteed to exist on mobile so reading
        // the message directly could cause an error.
        let errorMessage;
        try {
          errorMessage =
            (error as Error)?.message ?? (error as Error).toString();
        } catch {
          // Intentionally empty
        } finally {
          state.quoteFetchError = errorMessage ?? 'Unknown error';
        }
        state.quotesLoadingStatus = RequestStatus.ERROR;
      });
      // Track event and log error
      this.trackUnifiedSwapBridgeEvent(UnifiedSwapBridgeEventName.QuotesError, {
        ...context,
        failure_phase: FailurePhase.Quote,
        error_code: getQuoteFetchErrorCode(error),
      });
      console.log(
        `Failed to ${shouldStream ? 'stream' : 'fetch'} bridge quotes`,
        error,
      );
    } finally {
      traceWithoutImpact({
        name: traceName,
        startTime: quoteTraceStartTime,
        data: {
          srcChainId: formatChainIdToCaip(firstQuoteRequest.srcChainId),
          destChainId: formatChainIdToCaip(firstQuoteRequest.destChainId),
          ...(!isBatchSellRequest && {
            request_id: quoteTraceRequestId,
            feature_id: context.feature_id,
            result: traceResult,
          }),
        },
      });
    }

    // Update refresh count after fetching, validation and fee calculation have completed
    this.update((state) => {
      state.quotesRefreshCount += 1;
    });
    const hasNoFundedQuoteRequests = quoteRequests.every(
      ({ insufficientBal }) => Boolean(insufficientBal),
    );

    if (
      hasNoFundedQuoteRequests
        ? // If all quote requests are insufficiently funded, stop polling
          // So if a BatchSell has at least 1 sufficiently funded quote request, polling continues
          true
        : // Otherwise continue polling until the maximum number of refreshes has been reached
          this.state.quotesRefreshCount >= maxRefreshCount
    ) {
      this.stopAllPolling();
    }
  };

  readonly #handleQuoteStreaming = async ({
    quoteRequests,
    featureId,
    jwt,
    selectedAccount,
    signal,
    traceProviderFirstResult,
  }: {
    quoteRequests: GenericQuoteRequest[];
    featureId: FeatureId;
    jwt?: string;
    selectedAccount?: InternalAccount;
    signal?: AbortSignal;
    traceProviderFirstResult: (
      providerData: Parameters<typeof formatProviderLabel>[0],
    ) => void;
  }): Promise<number> => {
    /**
     * Tracks the number of valid quotes received from the current stream, which is used
     * to determine when to clear the quotes list and set the initial load time
     */
    let validQuotesCounter = 0;
    /**
     * Tracks all pending promises from appendFeesToQuotes calls to ensure they complete
     * before setting quotesLoadingStatus to FETCHED
     */
    const pendingFeeAppendPromises = new Set<Promise<void>>();

    await fetchBridgeQuoteStream(
      this.#fetchFn,
      quoteRequests,
      signal,
      featureId,
      this.#clientId,
      jwt,
      this.#config.customBridgeApiBaseUrl ?? BRIDGE_PROD_API_BASE_URL,
      {
        onQuoteValidationFailure: (validationFailures) =>
          this.#trackQuoteValidationFailures(validationFailures, featureId),
        onValidQuoteReceived: async (quote: QuoteResponse) => {
          const feeAppendPromise = (async () => {
            const quotesWithFees = await appendFeesToQuotes(
              quote.chainId,
              [quote],
              this.messenger,
              this.#getLayer1GasFee,
              selectedAccount,
            );
            if (quotesWithFees.length > 0) {
              validQuotesCounter += 1;
              traceProviderFirstResult(quote.quote);
            }
            this.update((state) => {
              // Clear previous quotes and quotes load time when first quote in the current
              // polling loop is received
              // This enables clients to continue showing the previous quotes while new
              // quotes are loading
              // Note: If there are no valid quotes until the 2nd fetch, quotesInitialLoadTime will be > refreshRate
              if (validQuotesCounter === 1) {
                state.quotes = DEFAULT_BRIDGE_CONTROLLER_STATE.quotes;
                if (!state.quotesInitialLoadTime && this.#quotesFirstFetched) {
                  // Set the initial load time after the first quote is received
                  state.quotesInitialLoadTime =
                    Date.now() - this.#quotesFirstFetched;
                }
              }
              state.quotes = [...state.quotes, ...quotesWithFees];
            });
            if (
              validQuotesCounter === 1 &&
              quotesWithFees.length > 0 &&
              this.#getShouldYieldAfterFirstQuote?.()
            ) {
              await new Promise((resolve) => setTimeout(resolve, 0));
            }
          })();
          pendingFeeAppendPromises.add(feeAppendPromise);
          feeAppendPromise
            .catch((error) => {
              // Catch errors to prevent them from breaking stream processing
              // If appendFeesToQuotes throws, the state update never happens, so no invalid entry is added
              console.error('Error appending fees to quote', error);
            })
            .finally(() => {
              pendingFeeAppendPromises.delete(feeAppendPromise);
            });
          // Await the promise to ensure errors are caught and handled before continuing
          // The promise is also tracked in pendingFeeAppendPromises for onClose to wait for
          await feeAppendPromise;
        },
        onTokenWarning: (warning) => {
          this.update((state) => {
            const isDuplicate = state.tokenWarnings.some(
              (existing) => existing.feature_id === warning.feature_id,
            );
            if (!isDuplicate) {
              state.tokenWarnings = [...state.tokenWarnings, warning];
            }
          });
        },
        onComplete: (data) => {
          this.update((state) => {
            state.quoteStreamComplete = data;
          });
        },
        onClose: async () => {
          // Wait for all pending appendFeesToQuotes operations to complete
          // before setting quotesLoadingStatus to FETCHED
          await Promise.allSettled(Array.from(pendingFeeAppendPromises));
          this.update((state) => {
            // If there are no valid quotes in the current stream, clear the quotes list
            // to remove quotes from the previous stream
            if (validQuotesCounter === 0) {
              state.quotes = DEFAULT_BRIDGE_CONTROLLER_STATE.quotes;
            }
            state.quotesLoadingStatus = RequestStatus.FETCHED;
          });
        },
      },
      this.#clientVersion,
    );

    return validQuotesCounter;
  };

  readonly #setMinimumBalanceForRentExemptionInLamports = async (
    srcChainId: GenericQuoteRequest['srcChainId'],
    snapId?: string,
  ) => {
    if (!isSolanaChainId(srcChainId) || !snapId) {
      return;
    }
    const minimumBalanceForRentExemptionInLamports =
      await getMinimumBalanceForRentExemptionInLamports(snapId, this.messenger);
    this.update((state) => {
      state.minimumBalanceForRentExemptionInLamports =
        minimumBalanceForRentExemptionInLamports;
    });
  };

  #getMultichainSelectedAccount(
    walletAddress?: GenericQuoteRequest['walletAddress'],
  ) {
    // Assume that all quotes in a batch are for the same account
    const addressToUse =
      walletAddress ?? this.state.quoteRequest[0].walletAddress;
    if (!addressToUse) {
      throw new Error('Account address is required');
    }
    const selectedAccount = getAccountByAddress(this.messenger, addressToUse);
    return selectedAccount;
  }

  readonly #getJwt = async (): Promise<string | undefined> => {
    try {
      const token = await this.messenger.call(
        'AuthenticationController:getBearerToken',
      );
      return token;
    } catch (error) {
      console.error('Error getting JWT token for bridge-api request', error);
      return undefined;
    }
  };

  readonly #getRequestMetadata = (
    quoteRequestIndex: number = 0,
  ): Omit<
    RequestMetadata,
    'stx_enabled' | 'usd_amount_source' | 'security_warnings'
  > => {
    const quoteRequest = this.state.quoteRequest[quoteRequestIndex];
    const { walletAddress } = quoteRequest;
    const accountHardwareType = getAccountHardwareType(
      walletAddress
        ? this.#getMultichainSelectedAccount(walletAddress)
        : undefined,
    );

    return {
      slippage_limit: quoteRequest.slippage ?? 0,
      swap_type: getSwapTypeFromQuote(quoteRequest),
      custom_slippage: isCustomSlippage(quoteRequest.slippage),
      account_hardware_type: accountHardwareType,
      is_hardware_wallet: accountHardwareType !== null,
    };
  };

  readonly #getQuoteFetchData = (): Omit<
    QuoteFetchData,
    'best_quote_provider' | 'price_impact' | 'can_submit'
  > => {
    return {
      quotes_count: this.state.quotes.length,
      quotes_list: this.state.quotes.map(({ quote }) =>
        formatProviderLabel(quote),
      ),
      initial_load_time_all_quotes: this.state.quotesInitialLoadTime ?? 0,
      has_gas_included_quote: this.state.quotes.some(
        ({ quote }) => quote.gasIncluded,
      ),
    };
  };

  readonly #getEventProperties = <
    EventName extends BridgeControllerMetricsEventName,
  >(
    eventName: EventName,
    propertiesFromClient: Pick<
      RequiredEventContextFromClient,
      EventName
    >[EventName],
    quoteRequestIndex: number = 0,
  ) => {
    const clientProps = propertiesFromClient as Record<string, unknown>;
    const baseProperties = {
      ...propertiesFromClient,
      location: clientProps?.location ?? this.#location,
      action_type: MetricsActionType.SWAPBRIDGE_V1,
    };
    const inputPrimaryDenominationProperties = {
      input_primary_denomination: this.state.inputPrimaryDenomination,
    };
    const batchSellClientChainProperties = propertiesFromClient as Pick<
      RequiredEventContextFromClient[BatchSellMetricsEventName.BatchSellTokenPageViewed],
      'chain_id_source' | 'chain_id_destination'
    >;
    const batchSellBaseProperties = {
      chain_id_source: batchSellClientChainProperties.chain_id_source,
      chain_id_destination: batchSellClientChainProperties.chain_id_destination,
      location: clientProps?.location ?? this.#location,
    };
    const quoteRequest = this.state.quoteRequest[quoteRequestIndex];
    switch (eventName) {
      case UnifiedSwapBridgeEventName.ButtonClicked:
        return {
          ...getRequestParams(
            quoteRequest,
            this.state.tokenSecurityTypeDestination,
          ),
          ...baseProperties,
        };
      case UnifiedSwapBridgeEventName.PageViewed:
        return {
          ...getRequestParams(
            quoteRequest,
            this.state.tokenSecurityTypeDestination,
          ),
          ...this.#getRequestMetadata(),
          ...inputPrimaryDenominationProperties,
          ...baseProperties,
        };
      case BatchSellMetricsEventName.BatchSellTokenPageViewed:
        return batchSellBaseProperties;
      case BatchSellMetricsEventName.BatchSellTokenPageContinueClicked: {
        const propsFromClient =
          propertiesFromClient as RequiredEventContextFromClient[BatchSellMetricsEventName.BatchSellTokenPageContinueClicked];
        return {
          ...batchSellBaseProperties,
          source_token_count: propsFromClient.source_token_addresses.length,
          source_token_symbols: propsFromClient.source_token_symbols,
          source_token_addresses: propsFromClient.source_token_addresses,
        };
      }
      case BatchSellMetricsEventName.BatchSellQuotePageViewed:
      case BatchSellMetricsEventName.BatchSellQuotePageReviewClicked: {
        const propsFromClient =
          propertiesFromClient as RequiredEventContextFromClient[BatchSellMetricsEventName.BatchSellQuotePageViewed];
        return {
          ...batchSellBaseProperties,
          source_token_count: propsFromClient.source_token_addresses.length,
          source_token_symbols: propsFromClient.source_token_symbols,
          source_token_addresses: propsFromClient.source_token_addresses,
          destination_token_symbol: propsFromClient.destination_token_symbol,
          destination_token_address: propsFromClient.destination_token_address,
          usd_amount_source_tokens: propsFromClient.usd_amount_source_tokens,
          usd_amount_source_total: propsFromClient.usd_amount_source_total,
          source_token_slippages: propsFromClient.source_token_slippages,
        };
      }
      case BatchSellMetricsEventName.BatchSellReviewModalSubmitted: {
        const reviewModalProperties =
          propertiesFromClient as RequiredEventContextFromClient[BatchSellMetricsEventName.BatchSellReviewModalSubmitted];
        return {
          ...batchSellBaseProperties,
          source_token_count:
            reviewModalProperties.source_token_addresses.length,
          source_token_symbols: reviewModalProperties.source_token_symbols,
          source_token_addresses: reviewModalProperties.source_token_addresses,
          destination_token_symbol:
            reviewModalProperties.destination_token_symbol,
          destination_token_address:
            reviewModalProperties.destination_token_address,
          usd_amount_source_tokens:
            reviewModalProperties.usd_amount_source_tokens,
          usd_amount_source_total:
            reviewModalProperties.usd_amount_source_total,
          source_token_slippages: reviewModalProperties.source_token_slippages,
          usd_quoted_gas: reviewModalProperties.usd_quoted_gas,
          usd_quoted_return: reviewModalProperties.usd_quoted_return,
        };
      }
      case UnifiedSwapBridgeEventName.FiatCryptoToggleClicked:
        return {
          ...getRequestParams(
            quoteRequest,
            this.state.tokenSecurityTypeDestination,
          ),
          swap_type: getSwapTypeFromQuote(quoteRequest),
          ...baseProperties,
        };
      case UnifiedSwapBridgeEventName.QuotesValidationFailed:
        return {
          ...getRequestParams(
            quoteRequest,
            this.state.tokenSecurityTypeDestination,
          ),
          refresh_count: this.state.quotesRefreshCount,
          ...baseProperties,
        };
      case UnifiedSwapBridgeEventName.QuotesReceived:
        return {
          ...getRequestParams(
            quoteRequest,
            this.state.tokenSecurityTypeDestination,
          ),
          ...this.#getRequestMetadata(),
          ...this.#getQuoteFetchData(),
          refresh_count: this.state.quotesRefreshCount,
          has_sufficient_funds: !quoteRequest.insufficientBal,
          ...inputPrimaryDenominationProperties,
          ...baseProperties,
        };
      case UnifiedSwapBridgeEventName.QuotesRequested:
        return {
          ...getRequestParams(
            quoteRequest,
            this.state.tokenSecurityTypeDestination,
          ),
          ...this.#getRequestMetadata(),
          has_sufficient_funds: !quoteRequest.insufficientBal,
          ...inputPrimaryDenominationProperties,
          ...baseProperties,
        };
      case UnifiedSwapBridgeEventName.QuotesError:
        return {
          ...getRequestParams(
            quoteRequest,
            this.state.tokenSecurityTypeDestination,
          ),
          ...this.#getRequestMetadata(),
          error_message: this.state.quoteFetchError,
          has_sufficient_funds: !quoteRequest.insufficientBal,
          failure_phase: FailurePhase.Quote,
          error_code: SwapBridgeErrorCode.QuoteFetchFailed,
          ...baseProperties,
        };
      case UnifiedSwapBridgeEventName.Failed:
        // Populate the properties that the error occurred before the tx was submitted
        return {
          ...baseProperties,
          ...getRequestParams(
            quoteRequest,
            this.state.tokenSecurityTypeDestination,
          ),
          ...this.#getRequestMetadata(),
          ...this.#getQuoteFetchData(),
          ...propertiesFromClient,
        };
      case UnifiedSwapBridgeEventName.AllQuotesOpened:
      case UnifiedSwapBridgeEventName.AllQuotesSorted:
      case UnifiedSwapBridgeEventName.QuoteSelected:
        return {
          ...getRequestParams(
            quoteRequest,
            this.state.tokenSecurityTypeDestination,
          ),
          ...this.#getRequestMetadata(),
          ...this.#getQuoteFetchData(),
          ...baseProperties,
        };
      case UnifiedSwapBridgeEventName.AssetDetailTooltipClicked:
      case UnifiedSwapBridgeEventName.AssetPickerOpened:
        return baseProperties;
      // Inject `token_security_type_destination` from controller state so the
      // field is always present on this event. `baseProperties` (which spreads
      // `propertiesFromClient`) wins if the client supplies a value explicitly.
      case UnifiedSwapBridgeEventName.InputSourceDestinationSwitched:
        return {
          token_security_type_destination:
            this.state.tokenSecurityTypeDestination,
          ...baseProperties,
        };
      // These events may be published after the bridge-controller state is reset
      // So the BridgeStatusController populates all the properties
      case UnifiedSwapBridgeEventName.Submitted:
      case UnifiedSwapBridgeEventName.Completed:
        return propertiesFromClient;
      case UnifiedSwapBridgeEventName.InputChanged:
      default:
        return baseProperties;
    }
  };

  readonly #flushPendingInputChangedEvents = () => {
    const trackInputChangedEvents = this.#pendingInputChangedEvents;
    this.#pendingInputChangedEvents = undefined;
    trackInputChangedEvents?.();
  };

  readonly #trackInputChangedEvents = (
    paramsToUpdate: Partial<GenericQuoteRequest>,
    featureId: FeatureId,
    quoteRequestIndex: number = 0,
    previousQuoteRequest = this.state.quoteRequest[quoteRequestIndex],
  ) => {
    Object.entries(paramsToUpdate).forEach(([key, value]) => {
      const inputKey = toInputChangedPropertyKey[key as keyof QuoteRequest];
      const inputValue =
        toInputChangedPropertyValue[key as keyof QuoteRequest]?.(
          paramsToUpdate,
        );
      if (
        inputKey &&
        inputValue !== undefined &&
        previousQuoteRequest &&
        value !== previousQuoteRequest[key as keyof GenericQuoteRequest]
      ) {
        this.trackUnifiedSwapBridgeEvent(
          UnifiedSwapBridgeEventName.InputChanged,
          {
            input: inputKey,
            input_value: inputValue,
            location: this.#location,
            feature_id: featureId,
          },
        );
      }
    });
  };

  /**
   * This method tracks cross-chain swaps events
   *
   * @param eventName - The name of the event to track
   * @param propertiesFromClient - Properties that can't be calculated from the event name and need to be provided by the client
   * @param quoteRequestIndex - The index of the quote request to track the event for
   * @example
   * this.trackUnifiedSwapBridgeEvent(UnifiedSwapBridgeEventName.ActionOpened, {
   *   location: MetaMetricsSwapsEventSource.MainView,
   * });
   */
  trackUnifiedSwapBridgeEvent = <
    EventName extends BridgeControllerPublishedEventName,
  >(
    eventName: EventName,
    propertiesFromClient: EventContextFromClient<EventName>,
    quoteRequestIndex: number = 0,
  ) => {
    try {
      const payloadEventName = getPayloadEventName(eventName);
      const combinedPropertiesForEvent = this.#getEventProperties(
        payloadEventName,
        propertiesFromClient,
        quoteRequestIndex,
      );

      this.#trackMetaMetricsFn(
        eventName,
        combinedPropertiesForEvent as CrossChainSwapsEventProperties<EventName>,
      );
    } catch (error) {
      console.error(
        `Error tracking cross-chain swaps MetaMetrics event ${eventName}`,
        error,
      );
    }
  };

  /**
   *
   * @param walletAddress - The address of the account to get the allowance for
   * @param contractAddress - The address of the ERC20 token contract on mainnet
   * @param destinationChainId - The chain ID of the destination network
   * @returns The atomic allowance of the ERC20 token contract
   */
  readonly #getUSDTMainnetAllowance = async (
    walletAddress: string,
    contractAddress: string,
    destinationChainId: GenericQuoteRequest['destChainId'],
  ): Promise<string> => {
    const provider = getNetworkClientByChainId(
      this.messenger,
      CHAIN_IDS.MAINNET,
    )?.provider;
    if (!provider) {
      throw new Error('No provider found');
    }

    const ethersProvider = new Web3Provider(provider);
    const contract = new Contract(contractAddress, abiERC20, ethersProvider);
    const spenderAddress = isCrossChain(CHAIN_IDS.MAINNET, destinationChainId)
      ? METABRIDGE_ETHEREUM_ADDRESS
      : SWAPS_CONTRACT_ADDRESSES[CHAIN_IDS.MAINNET];
    const allowance: BigNumber = await contract.allowance(
      walletAddress,
      spenderAddress,
    );
    return allowance.toString();
  };
}
