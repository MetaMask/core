import { v4 as uuidv4 } from 'uuid';

import type { CandlePeriod } from '../constants/chartConfig.js';
import { PerpsMeasurementName } from '../constants/performanceMetrics.js';
import { PERPS_CONSTANTS } from '../constants/perpsConfig.js';
import { buildMarketNumericValues } from '../internal/marketNumericValues.js';
import { PERPS_ERROR_CODES } from '../perpsErrorCodes.js';
import { AggregatedPerpsProvider } from '../providers/AggregatedPerpsProvider.js';
import type { VenueMarketData } from '../providers/AggregatedPerpsProvider.js';
import { isPerpsProviderType } from '../routing/isPerpsProviderType.js';
import { PerpsTraceNames, PerpsTraceOperations } from '../types/index.js';
import type {
  PerpsProvider,
  Position,
  GetPositionsParams,
  AccountState,
  GetAccountStateParams,
  HistoricalPortfolioResult,
  GetHistoricalPortfolioParams,
  OrderFill,
  GetOrderFillsParams,
  Funding,
  GetFundingParams,
  Order,
  GetOrdersParams,
  MarketInfo,
  GetMarketDataWithPricesParams,
  GetMarketsParams,
  GetAvailableDexsParams,
  LiquidationPriceParams,
  MaintenanceMarginParams,
  PositionModifyPreviewParams,
  PositionModifyPreviewResult,
  CrossLiquidationEstimate,
  EstimateCrossLiquidationParams,
  FeeCalculationParams,
  FeeCalculationResult,
  OrderParams,
  ClosePositionParams,
  AssetRoute,
  PerpsPlatformDependencies,
  PerpsMarketData,
  PerpsGlobalSnapshotResult,
  PerpsProviderType,
  TerminalAssetMetadata,
} from '../types/index.js';
import type { CandleData } from '../types/perps-types.js';
import { coalescePerpsRestRequest } from '../utils/coalescePerpsRestRequest.js';
import { ensureError, isAbortError } from '../utils/errorUtils.js';
import {
  applyMarketFilters,
  getSnapshotMarketIdentity,
} from '../utils/marketUtils.js';
import { applyFeeResolution } from '../utils/subscriptionFeeWaiver.js';
import type {
  GlobalSnapshotContext,
  ServiceContext,
} from './ServiceContext.js';

/**
 * MarketDataService
 *
 * Handles all read-only data-fetching operations for the Perps controller.
 * This service is stateless and delegates to the provider.
 * The controller is responsible for tracing and state management.
 *
 * Instance-based service with constructor injection of platform dependencies.
 */
export class MarketDataService {
  readonly #deps: PerpsPlatformDependencies;

  /**
   * Create a new MarketDataService instance
   *
   * @param deps - Platform dependencies for logging, metrics, etc.
   */
  constructor(deps: PerpsPlatformDependencies) {
    this.#deps = deps;
  }

  /**
   * Get current positions
   * Handles full orchestration: tracing, error logging, state management, and provider delegation
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.params - The operation parameters.
   * @param options.context - The service context for dependencies.
   * @returns The result of the operation.
   */
  async getPositions(options: {
    provider: PerpsProvider;
    params?: GetPositionsParams;
    context: ServiceContext;
  }): Promise<Position[]> {
    const { provider, params, context } = options;
    const traceId = uuidv4();
    let traceData: { success: boolean; error?: string } | undefined;

    try {
      this.#deps.tracer.trace({
        name: PerpsTraceNames.GetPositions,
        id: traceId,
        op: PerpsTraceOperations.Operation,
        tags: {
          provider: context.tracingContext.provider,
          isTestnet: String(context.tracingContext.isTestnet),
        },
      });

      const positions = await provider.getPositions(params);

      // Update state on success (if stateManager is provided)
      if (context.stateManager) {
        context.stateManager.update((state) => {
          state.lastUpdateTimestamp = Date.now();
          state.lastError = null;
        });
      }

      traceData = { success: true };
      return positions;
    } catch (error) {
      const errorMessage =
        error instanceof Error
          ? error.message
          : PERPS_ERROR_CODES.POSITIONS_FAILED;

      // Update error state (if stateManager is provided)
      if (context.stateManager) {
        context.stateManager.update((state) => {
          state.lastError = errorMessage;
          state.lastUpdateTimestamp = Date.now();
        });
      }

      traceData = {
        success: false,
        error: errorMessage,
      };

      throw error;
    } finally {
      this.#deps.tracer.endTrace({
        name: PerpsTraceNames.GetPositions,
        id: traceId,
        data: traceData,
      });
    }
  }

  /**
   * Get order fills for a specific user or order
   * Handles full orchestration: tracing, error logging, and provider delegation
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.params - The operation parameters.
   * @param options.context - The service context for dependencies.
   * @param options.forceRefresh - Bypass the request-coalesce cache end-to-end
   * (user-initiated refresh).
   * @returns The result of the operation.
   */
  async getOrderFills(options: {
    provider: PerpsProvider;
    params?: GetOrderFillsParams;
    context: ServiceContext;
    /**
     * Bypass the request-coalesce cache. Use for user-initiated refresh
     * (pull-to-refresh, polling tick) so the fetch runs fresh.
     */
    forceRefresh?: boolean;
  }): Promise<OrderFill[]> {
    const { provider, params, context, forceRefresh } = options;
    const traceId = uuidv4();
    let traceData: { success: boolean; error?: string } | undefined;

    try {
      this.#deps.tracer.trace({
        name: PerpsTraceNames.OrderFillsFetch,
        id: traceId,
        op: PerpsTraceOperations.Operation,
        tags: {
          provider: context.tracingContext.provider,
          isTestnet: String(context.tracingContext.isTestnet),
        },
      });

      // Pagination / explicit end-window callers bypass the shared cache so
      // their specific page never collides with the default "recent fills"
      // bucket. Day-granular startTime bucket prevents a ~90d caller from
      // sharing payloads with an all-history caller.
      const isPaginated =
        params?.limit !== undefined || params?.endTime !== undefined;

      if (isPaginated) {
        const result = await provider.getOrderFills(params, { forceRefresh });
        traceData = { success: true };
        return result;
      }

      // Non-paginated: resolve the caller's account so the cache key is
      // account-scoped. Without this, callers that omit params.accountId
      // (the common hook path) would collide on a shared "default" bucket —
      // after an account switch, account B could receive account A's
      // still-fresh payload until the TTL expired. Pin the resolved id onto
      // the forwarded params so the provider cannot re-resolve to a different
      // account between our resolve() and its fetch (TOCTOU guard).
      const resolvedAccountId =
        params?.accountId ?? (await provider.getCurrentAccountId());
      const pinnedParams: GetOrderFillsParams = {
        ...params,
        accountId: resolvedAccountId,
      };
      const result = await coalescePerpsRestRequest(
        [
          context.tracingContext.provider,
          context.tracingContext.isTestnet ? 'testnet' : 'mainnet',
          'getOrderFills',
          resolvedAccountId,
          params?.throwOnUnavailable ? 'strict' : 'lenient',
          params?.aggregateByTime === true ? 'agg' : 'raw',
          params?.startTime === undefined
            ? 'unbounded'
            : `s${Math.floor(params.startTime / 86_400_000)}`,
        ].join('|'),
        () => provider.getOrderFills(pinnedParams, { forceRefresh }),
        { forceRefresh },
      );

      traceData = { success: true };
      return result;
    } catch (error) {
      this.#deps.logger.error(
        ensureError(error, 'MarketDataService.getOrderFills'),
        {
          tags: {
            feature: PERPS_CONSTANTS.FeatureName,
            provider: context.tracingContext.provider,
            network: context.tracingContext.isTestnet ? 'testnet' : 'mainnet',
          },
          context: {
            name: context.errorContext.controller,
            data: {
              method: context.errorContext.method,
              params,
            },
          },
        },
      );

      traceData = {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
      throw error;
    } finally {
      this.#deps.tracer.endTrace({
        name: PerpsTraceNames.OrderFillsFetch,
        id: traceId,
        data: traceData,
      });
    }
  }

  /**
   * Get historical user orders (order lifecycle)
   * Handles full orchestration: tracing, error logging, and provider delegation
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.params - The operation parameters.
   * @param options.context - The service context for dependencies.
   * @param options.forceRefresh - Bypass the request-coalesce cache end-to-end
   * (user-initiated refresh).
   * @returns The result of the operation.
   */
  async getOrders(options: {
    provider: PerpsProvider;
    params?: GetOrdersParams;
    context: ServiceContext;
    /**
     * Bypass the request-coalesce cache. Use for user-initiated refresh.
     */
    forceRefresh?: boolean;
  }): Promise<Order[]> {
    const { provider, params, context, forceRefresh } = options;
    const traceId = uuidv4();
    let traceData: { success: boolean; error?: string } | undefined;

    try {
      this.#deps.tracer.trace({
        name: PerpsTraceNames.OrdersFetch,
        id: traceId,
        op: PerpsTraceOperations.Operation,
        tags: {
          provider: context.tracingContext.provider,
          isTestnet: String(context.tracingContext.isTestnet),
        },
      });

      const isPaginated =
        params?.limit !== undefined ||
        params?.offset !== undefined ||
        params?.endTime !== undefined;

      if (isPaginated) {
        const result = await provider.getOrders(params, { forceRefresh });
        traceData = { success: true };
        return result;
      }

      // Non-paginated: resolve the caller's account so the cache key is
      // account-scoped (see getOrderFills for rationale). Pin the resolved
      // id onto the forwarded params so the provider cannot re-resolve to a
      // different account between our resolve() and its fetch.
      const resolvedAccountId =
        params?.accountId ?? (await provider.getCurrentAccountId());
      const pinnedParams: GetOrdersParams = {
        ...params,
        accountId: resolvedAccountId,
      };
      const result = await coalescePerpsRestRequest(
        [
          context.tracingContext.provider,
          context.tracingContext.isTestnet ? 'testnet' : 'mainnet',
          'getOrders',
          resolvedAccountId,
        ].join('|'),
        () => provider.getOrders(pinnedParams, { forceRefresh }),
        { forceRefresh },
      );

      traceData = { success: true };
      return result;
    } catch (error) {
      this.#deps.logger.error(
        ensureError(error, 'MarketDataService.getOrders'),
        {
          tags: {
            feature: PERPS_CONSTANTS.FeatureName,
            provider: context.tracingContext.provider,
            network: context.tracingContext.isTestnet ? 'testnet' : 'mainnet',
          },
          context: {
            name: context.errorContext.controller,
            data: {
              method: context.errorContext.method,
              params,
            },
          },
        },
      );

      traceData = {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
      throw error;
    } finally {
      this.#deps.tracer.endTrace({
        name: PerpsTraceNames.OrdersFetch,
        id: traceId,
        data: traceData,
      });
    }
  }

  /**
   * Get current open orders
   * Handles full orchestration: tracing, error logging, performance measurement, and provider delegation
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.params - The operation parameters.
   * @param options.context - The service context for dependencies.
   * @returns The result of the operation.
   */
  async getOpenOrders(options: {
    provider: PerpsProvider;
    params?: GetOrdersParams;
    context: ServiceContext;
  }): Promise<Order[]> {
    const { provider, params, context } = options;
    const traceId = uuidv4();
    const startTime = this.#deps.performance.now();
    let traceData: { success: boolean; error?: string } | undefined;

    try {
      this.#deps.tracer.trace({
        name: PerpsTraceNames.OrdersFetch,
        id: traceId,
        op: PerpsTraceOperations.Operation,
        tags: {
          provider: context.tracingContext.provider,
          isTestnet: String(context.tracingContext.isTestnet),
        },
      });

      const result = await provider.getOpenOrders(params);

      const completionDuration = this.#deps.performance.now() - startTime;
      this.#deps.tracer.setMeasurement(
        PerpsMeasurementName.PerpsGetOpenOrdersOperation,
        completionDuration,
        'millisecond',
      );

      traceData = { success: true };
      return result;
    } catch (error) {
      this.#deps.logger.error(
        ensureError(error, 'MarketDataService.getOpenOrders'),
        {
          tags: {
            feature: PERPS_CONSTANTS.FeatureName,
            provider: context.tracingContext.provider,
            network: context.tracingContext.isTestnet ? 'testnet' : 'mainnet',
          },
          context: {
            name: context.errorContext.controller,
            data: {
              method: context.errorContext.method,
              params,
            },
          },
        },
      );

      traceData = {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
      throw error;
    } finally {
      this.#deps.tracer.endTrace({
        name: PerpsTraceNames.OrdersFetch,
        id: traceId,
        data: traceData,
      });
    }
  }

  /**
   * Get funding rates
   * Handles full orchestration: tracing, error logging, and provider delegation
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.params - The operation parameters.
   * @param options.context - The service context for dependencies.
   * @param options.forceRefresh - Bypass the request-coalesce cache end-to-end
   * (user-initiated refresh).
   * @returns The result of the operation.
   */
  async getFunding(options: {
    provider: PerpsProvider;
    params?: GetFundingParams;
    context: ServiceContext;
    /**
     * Bypass the request-coalesce cache. Use for user-initiated refresh.
     */
    forceRefresh?: boolean;
  }): Promise<Funding[]> {
    const { provider, params, context, forceRefresh } = options;
    const traceId = uuidv4();
    let traceData: { success: boolean; error?: string } | undefined;

    try {
      this.#deps.tracer.trace({
        name: PerpsTraceNames.FundingFetch,
        id: traceId,
        op: PerpsTraceOperations.Operation,
        tags: {
          provider: context.tracingContext.provider,
          isTestnet: String(context.tracingContext.isTestnet),
        },
      });

      const isPaginated =
        params?.limit !== undefined ||
        params?.offset !== undefined ||
        params?.startTime !== undefined ||
        params?.endTime !== undefined;

      if (isPaginated) {
        const result = await provider.getFunding(params, { forceRefresh });
        traceData = { success: true };
        return result;
      }

      // Non-paginated: resolve the caller's account so the cache key is
      // account-scoped (see getOrderFills for rationale). Pin the resolved
      // id onto the forwarded params so the provider cannot re-resolve to a
      // different account between our resolve() and its fetch.
      const resolvedAccountId =
        params?.accountId ?? (await provider.getCurrentAccountId());
      const pinnedParams: GetFundingParams = {
        ...params,
        accountId: resolvedAccountId,
      };
      const result = await coalescePerpsRestRequest(
        [
          context.tracingContext.provider,
          context.tracingContext.isTestnet ? 'testnet' : 'mainnet',
          'getFunding',
          resolvedAccountId,
          params?.throwOnUnavailable ? 'strict' : 'lenient',
        ].join('|'),
        () => provider.getFunding(pinnedParams, { forceRefresh }),
        { forceRefresh },
      );

      traceData = { success: true };
      return result;
    } catch (error) {
      this.#deps.logger.error(
        ensureError(error, 'MarketDataService.getFunding'),
        {
          tags: {
            feature: PERPS_CONSTANTS.FeatureName,
            provider: context.tracingContext.provider,
            network: context.tracingContext.isTestnet ? 'testnet' : 'mainnet',
          },
          context: {
            name: context.errorContext.controller,
            data: {
              method: context.errorContext.method,
              params,
            },
          },
        },
      );

      traceData = {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
      throw error;
    } finally {
      this.#deps.tracer.endTrace({
        name: PerpsTraceNames.FundingFetch,
        id: traceId,
        data: traceData,
      });
    }
  }

  /**
   * Get account state
   * Handles full orchestration: tracing, error logging, state management, and provider delegation
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.params - The operation parameters.
   * @param options.context - The service context for dependencies.
   * @returns The result of the operation.
   */
  async getAccountState(options: {
    provider: PerpsProvider;
    params?: GetAccountStateParams;
    context: ServiceContext;
  }): Promise<AccountState> {
    const { provider, params, context } = options;
    const traceId = uuidv4();
    let traceData: { success: boolean; error?: string } | undefined;

    try {
      this.#deps.tracer.trace({
        name: PerpsTraceNames.GetAccountState,
        id: traceId,
        op: PerpsTraceOperations.Operation,
        tags: {
          provider: context.tracingContext.provider,
          isTestnet: String(context.tracingContext.isTestnet),
          source: params?.source ?? 'unknown',
        },
      });

      const accountState = await provider.getAccountState(params);

      // Safety check for accountState
      if (!accountState) {
        const error = new Error(
          'Failed to get account state: received null/undefined response',
        );

        this.#deps.logger.error(
          ensureError(error, 'MarketDataService.getAccountState'),
          {
            tags: {
              feature: PERPS_CONSTANTS.FeatureName,
              provider: context.tracingContext.provider,
              network: context.tracingContext.isTestnet ? 'testnet' : 'mainnet',
            },
            context: {
              name: context.errorContext.controller,
              data: {
                method: context.errorContext.method,
                operation: 'nullAccountStateCheck',
              },
            },
          },
        );

        throw error;
      }

      // Update state on success (if stateManager is provided). A response that
      // no longer belongs to the current account-data context (for example the
      // default venue changed while the request was in flight) is returned to
      // the caller but must not overwrite the current venue's snapshot.
      if (context.stateManager) {
        const isCurrent =
          context.accountDataContext?.isCurrent(accountState) ?? true;
        if (isCurrent) {
          context.stateManager.update((state) => {
            state.accountState = accountState;
            state.lastUpdateTimestamp = Date.now();
            state.lastError = null;
          });
        }
      }

      traceData = { success: true };
      return accountState;
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : 'Account state fetch failed';

      // Update error state (if stateManager is provided)
      if (context.stateManager) {
        context.stateManager.update((state) => {
          state.lastError = errorMessage;
          state.lastUpdateTimestamp = Date.now();
        });
      }

      traceData = {
        success: false,
        error: errorMessage,
      };

      throw error;
    } finally {
      this.#deps.tracer.endTrace({
        name: PerpsTraceNames.GetAccountState,
        id: traceId,
        data: traceData,
      });
    }
  }

  /**
   * Get historical portfolio data
   * Handles full orchestration: tracing, error logging, state management, and provider delegation
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.params - The operation parameters.
   * @param options.context - The service context for dependencies.
   * @returns The result of the operation.
   */
  async getHistoricalPortfolio(options: {
    provider: PerpsProvider;
    params?: GetHistoricalPortfolioParams;
    context: ServiceContext;
  }): Promise<HistoricalPortfolioResult> {
    const { provider, params, context } = options;
    const traceId = uuidv4();
    let traceData: { success: boolean; error?: string } | undefined;

    try {
      this.#deps.tracer.trace({
        name: PerpsTraceNames.GetHistoricalPortfolio,
        id: traceId,
        op: PerpsTraceOperations.Operation,
        tags: {
          provider: context.tracingContext.provider,
          isTestnet: String(context.tracingContext.isTestnet),
        },
      });

      if (!provider.getHistoricalPortfolio) {
        throw new Error('Historical portfolio not supported by provider');
      }

      const result = await provider.getHistoricalPortfolio(params);

      traceData = { success: true };
      return result;
    } catch (error) {
      const errorMessage =
        error instanceof Error
          ? error.message
          : 'Failed to get historical portfolio';

      this.#deps.logger.error(
        ensureError(error, 'MarketDataService.getHistoricalPortfolio'),
        {
          tags: {
            feature: PERPS_CONSTANTS.FeatureName,
            provider: context.tracingContext.provider,
            network: context.tracingContext.isTestnet ? 'testnet' : 'mainnet',
          },
          context: {
            name: context.errorContext.controller,
            data: {
              method: context.errorContext.method,
              params,
            },
          },
        },
      );

      // Update error state (if stateManager is provided)
      if (context.stateManager) {
        context.stateManager.update((state) => {
          state.lastError = errorMessage;
          state.lastUpdateTimestamp = Date.now();
        });
      }

      traceData = {
        success: false,
        error: errorMessage,
      };

      throw error;
    } finally {
      this.#deps.tracer.endTrace({
        name: PerpsTraceNames.GetHistoricalPortfolio,
        id: traceId,
        data: traceData,
      });
    }
  }

  /**
   * Apply the same allowlist, DEX, and symbol filters the legacy market list uses.
   *
   * @param markets - Candidate markets.
   * @param params - Caller filters. `skipFilters` skips only the allowlist.
   * @param isMarketAllowed - Allowlist and blocklist predicate.
   * @returns The filtered list, which may be empty.
   */
  #filterMarketInfos(
    markets: MarketInfo[],
    params: GetMarketsParams | undefined,
    isMarketAllowed: ((symbol: string) => boolean) | undefined,
  ): MarketInfo[] {
    let filtered = markets;
    if (!params?.skipFilters && isMarketAllowed) {
      filtered = filtered.filter((market) => isMarketAllowed(market.name));
    }
    if (params?.dex !== undefined) {
      const dexPrefix = params.dex ? `${params.dex}:` : '';
      filtered = filtered.filter((market) =>
        dexPrefix
          ? market.name.startsWith(dexPrefix)
          : !market.name.includes(':'),
      );
    }
    const symbols = params?.symbols;
    if (symbols?.length) {
      filtered = filtered.filter((market) =>
        symbols.some(
          (symbol) => market.name.toLowerCase() === symbol.toLowerCase(),
        ),
      );
    }
    return filtered;
  }

  /**
   * Read the snapshot for the caller's current identity.
   * A context change throws. Expiry and every other snapshot failure are
   * logged, then returned as undefined so the caller falls back once.
   *
   * @param globalSnapshot - Identity and race guard for this call.
   * @param logMethod - Log label for a rejected snapshot.
   * @returns The current snapshot, or undefined when the caller should fall back.
   */
  async #readCurrentGlobalSnapshot(
    globalSnapshot: GlobalSnapshotContext,
    logMethod: string,
  ): Promise<PerpsGlobalSnapshotResult | undefined> {
    const { terminalMarketService } = this.#deps;
    if (!terminalMarketService?.fetchGlobalSnapshot) {
      return undefined;
    }
    this.#assertSnapshotCurrent(globalSnapshot);
    try {
      const snapshot = await terminalMarketService.fetchGlobalSnapshot(
        globalSnapshot.request,
      );
      this.#assertSnapshotCurrent(globalSnapshot);
      if (!this.#isGlobalSnapshotFresh(snapshot)) {
        throw new Error('Terminal global snapshot expired');
      }
      return snapshot;
    } catch (snapshotError) {
      this.#assertSnapshotCurrent(globalSnapshot);
      terminalMarketService.logError(snapshotError, logMethod);
      return undefined;
    }
  }

  #isGlobalSnapshotFresh(
    snapshot: PerpsGlobalSnapshotResult | undefined,
  ): snapshot is PerpsGlobalSnapshotResult {
    return snapshot !== undefined && Date.now() < snapshot.expiresAt;
  }

  #assertSnapshotCurrent(globalSnapshot: GlobalSnapshotContext): void {
    if (!globalSnapshot.isCurrent()) {
      if (globalSnapshot.request.provider === 'hyperliquid') {
        throw Object.assign(
          new Error('Terminal global snapshot context changed'),
          {
            code: PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE,
          },
        );
      }
      throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
    }
  }

  /**
   * Pick the snapshot context for one venue.
   *
   * @param context - Snapshot contexts keyed by provider.
   * @param protocolId - The venue's provider id.
   * @returns That venue's context, or undefined when it has none.
   */
  #snapshotContextFor(
    context: ServiceContext,
    protocolId: string,
  ): GlobalSnapshotContext | undefined {
    if (protocolId !== 'hyperliquid' && protocolId !== 'lighter') {
      return undefined;
    }
    return (
      context.globalSnapshots?.[protocolId] ??
      (context.globalSnapshot?.request.provider === protocolId
        ? context.globalSnapshot
        : undefined)
    );
  }

  /**
   * Read one venue's market data. An accepted HyperLiquid snapshot replaces
   * the venue rows. A Lighter snapshot only adds display and discovery
   * fields to the venue rows, which keep Lighter's prices and trading rules.
   * Once a snapshot expires, live rows keep only its identity and display
   * fields, not its volume or open interest. A rejected snapshot leaves the
   * venue rows; without a snapshot context, `enrichLegacyTerminalMetadata`
   * adds legacy Terminal metadata to them.
   *
   * @param provider - The venue's provider.
   * @param globalSnapshot - The venue's snapshot context, if any.
   * @param enrichLegacyTerminalMetadata - Whether to add legacy Terminal metadata.
   * @returns Venue rows with their expiry and fallback when a snapshot was applied.
   */
  async #readVenueMarketData(
    provider: PerpsProvider,
    globalSnapshot: GlobalSnapshotContext | undefined,
    enrichLegacyTerminalMetadata: boolean,
  ): Promise<VenueMarketData> {
    const { terminalMarketService } = this.#deps;
    if (!globalSnapshot || !terminalMarketService?.fetchGlobalSnapshot) {
      // Fetch Terminal metadata before provider data. It enriches the
      // provider rows (name, keywords, tags, categories) but never replaces
      // live pricing or funding.
      let terminalMetadata: Map<string, TerminalAssetMetadata> | undefined;
      if (enrichLegacyTerminalMetadata && terminalMarketService) {
        try {
          const result = await terminalMarketService.fetchMarkets();
          if (result.metadata.size > 0) {
            terminalMetadata = result.metadata;
          }
        } catch (terminalError) {
          terminalMarketService.logError(
            terminalError,
            'getMarketDataWithPrices',
          );
        }
      }
      const markets = await provider.getMarketDataWithPrices();
      return terminalMetadata
        ? this.#enrichWithTerminalMetadata(markets, terminalMetadata)
        : markets;
    }

    const logMethod = 'getMarketDataWithPrices.globalSnapshot';
    if (globalSnapshot.request.provider === 'lighter') {
      const [markets, snapshot] = await Promise.all([
        provider.getMarketDataWithPrices(),
        this.#readCurrentGlobalSnapshot(globalSnapshot, logMethod),
      ]);
      this.#assertSnapshotCurrent(globalSnapshot);
      if (!snapshot) {
        return markets;
      }
      // An expired snapshot still supplies the identity, so the venue keeps
      // pairing with the others, but not its expired volume or open interest.
      const withIdentity = (): PerpsMarketData[] =>
        this.#mergeSnapshotMetadata(markets, snapshot.markets, {
          liveMeasurements: true,
        });
      if (!this.#isGlobalSnapshotFresh(snapshot)) {
        return withIdentity();
      }
      return {
        markets: this.#mergeSnapshotMetadata(markets, snapshot.markets),
        expiresAt: snapshot.expiresAt,
        getFallback: async (): Promise<PerpsMarketData[]> => withIdentity(),
      };
    }

    // A rejected HyperLiquid snapshot has one fallback to the provider and
    // is not followed by a second legacy Terminal request.
    const snapshot = await this.#readCurrentGlobalSnapshot(
      globalSnapshot,
      logMethod,
    );
    if (snapshot && snapshot.markets.length > 0) {
      return {
        markets: snapshot.markets.filter((market) =>
          globalSnapshot.isMarketAllowed(market.symbol),
        ),
        expiresAt: snapshot.expiresAt,
        getFallback: async (): Promise<PerpsMarketData[]> => {
          this.#assertSnapshotCurrent(globalSnapshot);
          const markets = await provider.getMarketDataWithPrices();
          this.#assertSnapshotCurrent(globalSnapshot);
          // Live rows carry no `marketKey`; the expired snapshot still
          // supplies the identity so the venue keeps pairing with the others.
          return this.#mergeSnapshotMetadata(markets, snapshot.markets, {
            liveMeasurements: true,
          });
        },
      };
    }
    const markets = await provider.getMarketDataWithPrices();
    this.#assertSnapshotCurrent(globalSnapshot);
    return markets;
  }

  /**
   * Add a snapshot's display and discovery fields to venue rows of the same
   * symbol. Price, change, funding and leverage stay with the venue; a row
   * the snapshot does not list is returned unchanged. The volume and open
   * interest sort values (`numericValues`) come from the snapshot with the
   * strings they are displayed as, unless `liveMeasurements` keeps the
   * venue's.
   *
   * @param markets - Rows from the venue's provider.
   * @param snapshotMarkets - Rows from the venue's snapshot.
   * @param options - Merge options.
   * @param options.liveMeasurements - Keep the venue's volume and open
   * interest, for a snapshot that has expired.
   * @returns The venue rows with snapshot metadata.
   */
  #mergeSnapshotMetadata(
    markets: PerpsMarketData[],
    snapshotMarkets: PerpsMarketData[],
    { liveMeasurements = false }: { liveMeasurements?: boolean } = {},
  ): PerpsMarketData[] {
    const snapshotBySymbol = new Map(
      snapshotMarkets.map((market) => [market.symbol, market]),
    );
    return markets.map((market) => {
      const snapshot = snapshotBySymbol.get(market.symbol);
      if (!snapshot) {
        return market;
      }
      const {
        name,
        description,
        iconUrl,
        marketType,
        categories,
        keywords,
        tags,
        listedAt,
        volume,
        openInterest,
      } = snapshot;
      const venueValues = market.numericValues;
      const numericValues =
        venueValues &&
        buildMarketNumericValues({
          price: venueValues.price,
          change24hPercent: venueValues.change24hPercent,
          volume: snapshot.numericValues?.volume,
          openInterest:
            openInterest === undefined
              ? venueValues.openInterest
              : snapshot.numericValues?.openInterest,
        });
      return {
        ...market,
        name,
        ...(!liveMeasurements && {
          volume,
          ...(numericValues && { numericValues }),
          ...(openInterest !== undefined && { openInterest }),
        }),
        ...(description !== undefined && { description }),
        ...(iconUrl !== undefined && { iconUrl }),
        ...(marketType !== undefined && { marketType }),
        ...(categories !== undefined && { categories }),
        ...(keywords !== undefined && { keywords }),
        ...(tags !== undefined && { tags }),
        ...(listedAt !== undefined && { listedAt }),
        ...getSnapshotMarketIdentity(snapshot),
      };
    });
  }

  /**
   * Read trading rules from the venue and join only snapshot market identity.
   *
   * @param provider - The direct or aggregated provider.
   * @param params - Trading-list query parameters.
   * @param context - Per-venue snapshot identities for this read.
   * @returns The venue trading rules with any available market keys and scales.
   */
  async #readProviderMarketInfos(
    provider: PerpsProvider,
    params: GetMarketsParams | undefined,
    context: ServiceContext,
  ): Promise<MarketInfo[]> {
    const lighter =
      provider.protocolId === 'lighter'
        ? this.#snapshotContextFor(context, 'lighter')
        : undefined;
    const venueContexts =
      provider instanceof AggregatedPerpsProvider
        ? Object.values(context.globalSnapshots ?? {})
        : [lighter].filter((snapshot) => snapshot !== undefined);
    if (params?.skipFilters || venueContexts.length === 0) {
      return provider.getMarkets(params);
    }
    const [markets, snapshots] = await Promise.all([
      provider.getMarkets(params),
      Promise.all(
        venueContexts.map(async (snapshotContext) => {
          const snapshot = await this.#readCurrentGlobalSnapshot(
            snapshotContext,
            'getMarkets.globalSnapshot',
          );
          return [snapshotContext.request.provider, snapshot] as const;
        }),
      ),
    ]);
    venueContexts.forEach((snapshotContext) =>
      this.#assertSnapshotCurrent(snapshotContext),
    );
    const byVenue = new Map<PerpsProviderType, Map<string, MarketInfo>>();
    for (const [venue, snapshot] of snapshots) {
      // Only the cross-venue identity is joined here, which does not go stale
      // the way prices do. A snapshot that expired while the provider read was
      // pending still keeps the venue pairing with the others.
      if (snapshot) {
        byVenue.set(
          venue,
          new Map(snapshot.marketInfos?.map((market) => [market.name, market])),
        );
      }
    }
    return markets.map((market) => {
      const venue = market.providerId ?? provider.protocolId;
      const snapshot =
        venue === 'hyperliquid' || venue === 'lighter'
          ? byVenue.get(venue)?.get(market.name)
          : undefined;
      return snapshot
        ? { ...market, ...getSnapshotMarketIdentity(snapshot) }
        : market;
    });
  }

  /**
   * Get available markets
   * Handles full orchestration: tracing, error logging, state management, and provider delegation.
   * For a direct HyperLiquid read, a configured global snapshot is the market
   * list, and a rejected snapshot falls back to the provider. Direct Lighter and aggregated reads return provider
   * trading rules and join only each venue's snapshot `marketKey` and
   * `priceScale`, matched by venue and market name.
   * `skipFilters` uses provider discovery because the snapshot DEX set is
   * restricted to the configured allowlist.
   * Without a snapshot URL, a direct HyperLiquid read uses the legacy Terminal
   * list and falls back to the provider on failure.
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.params - The operation parameters.
   * @param options.context - The service context for dependencies.
   * @param options.isMarketAllowed - Optional filter callback applied to
   * Terminal API results so that allowlist/blocklist rules from the provider
   * layer are enforced even when the provider is bypassed. Skipped when
   * `params.skipFilters` is true.
   * @returns The result of the operation.
   */
  async getMarkets(options: {
    provider: PerpsProvider;
    params?: GetMarketsParams;
    context: ServiceContext;
    isMarketAllowed?: (symbol: string) => boolean;
  }): Promise<MarketInfo[]> {
    const { provider, params, context, isMarketAllowed } = options;
    // The Terminal API describes HYPERLIQUID markets only: serving its
    // metadata (minimums, leverage caps) while another venue is active
    // would hand the UI the wrong venue's trading rules — found on
    // device as a Lighter order form defaulting below the venue floor.
    const isHyperLiquid = provider.protocolId === 'hyperliquid';
    const traceId = uuidv4();
    let traceData: { success: boolean; error?: string } | undefined;

    try {
      this.#deps.tracer.trace({
        name: PerpsTraceNames.GetMarkets,
        id: traceId,
        op: PerpsTraceOperations.Operation,
        tags: {
          provider: context.tracingContext.provider,
          isTestnet: String(context.tracingContext.isTestnet),
          ...(params?.symbols && {
            symbolCount: String(params.symbols.length),
          }),
          ...(params?.dex !== undefined && { dex: params.dex }),
        },
      });

      const recordSuccess = (markets: MarketInfo[]): MarketInfo[] => {
        if (context.stateManager) {
          context.stateManager.update((state) => {
            state.lastError = null;
            state.lastUpdateTimestamp = Date.now();
          });
        }
        traceData = { success: true };
        return markets;
      };

      // A configured snapshot URL is the list. Do not follow a rejected
      // snapshot with the legacy /v1 market request. Lighter trading rules stay with its provider,
      // so only a direct HyperLiquid read takes its list from the snapshot.
      const globalSnapshot =
        provider.protocolId === 'hyperliquid'
          ? this.#snapshotContextFor(context, 'hyperliquid')
          : undefined;
      const snapshotUrlConfigured = Boolean(
        this.#deps.terminalApi?.globalSnapshotUrl,
      );
      let snapshotAttempted = false;
      if (
        snapshotUrlConfigured &&
        !params?.skipFilters &&
        globalSnapshot &&
        this.#deps.terminalMarketService?.fetchGlobalSnapshot
      ) {
        snapshotAttempted = true;
        const snapshot = await this.#readCurrentGlobalSnapshot(
          globalSnapshot,
          'getMarkets.globalSnapshot',
        );
        if (snapshot && Array.isArray(snapshot.marketInfos)) {
          return recordSuccess(
            this.#filterMarketInfos(
              snapshot.marketInfos,
              params,
              isMarketAllowed,
            ),
          );
        }
        if (snapshot) {
          this.#deps.terminalMarketService?.logError(
            new Error('Terminal global snapshot has no market list'),
            'getMarkets.globalSnapshot',
          );
        }
      } else if (
        !snapshotUrlConfigured &&
        isHyperLiquid &&
        this.#deps.terminalMarketService
      ) {
        try {
          const { markets: terminalMarkets } =
            await this.#deps.terminalMarketService.fetchMarkets();
          if (terminalMarkets.length > 0) {
            const filtered = this.#filterMarketInfos(
              terminalMarkets,
              params,
              isMarketAllowed,
            );

            // A constrained /v1 miss falls through to the provider. That list
            // is partial, so an empty symbol or DEX filter must not hide a
            // market the provider still has.
            const isConstrainedQuery =
              (params?.symbols?.length ?? 0) > 0 || params?.dex !== undefined;
            if (!(filtered.length === 0 && isConstrainedQuery)) {
              return recordSuccess(filtered);
            }
          }
        } catch (terminalError) {
          this.#deps.terminalMarketService.logError(
            terminalError,
            'getMarkets',
          );
        }
      }

      const markets = await this.#readProviderMarketInfos(
        provider,
        params,
        context,
      );
      if (snapshotAttempted && globalSnapshot) {
        this.#assertSnapshotCurrent(globalSnapshot);
      }

      if (context.stateManager) {
        context.stateManager.update((state) => {
          state.lastError = null;
          state.lastUpdateTimestamp = Date.now();
        });
      }

      traceData = { success: true };
      return markets;
    } catch (error) {
      const errorMessage =
        error instanceof Error
          ? error.message
          : PERPS_ERROR_CODES.MARKETS_FAILED;

      this.#deps.logger.error(
        ensureError(error, 'MarketDataService.getMarkets'),
        {
          tags: {
            feature: PERPS_CONSTANTS.FeatureName,
            provider: context.tracingContext.provider,
            network: context.tracingContext.isTestnet ? 'testnet' : 'mainnet',
          },
          context: {
            name: context.errorContext.controller,
            data: {
              method: context.errorContext.method,
              params,
            },
          },
        },
      );

      if (context.stateManager) {
        context.stateManager.update((state) => {
          state.lastError = errorMessage;
          state.lastUpdateTimestamp = Date.now();
        });
      }

      traceData = {
        success: false,
        error: errorMessage,
      };

      throw error;
    } finally {
      this.#deps.tracer.endTrace({
        name: PerpsTraceNames.GetMarkets,
        id: traceId,
        data: traceData,
      });
    }
  }

  /**
   * Get market data with prices (includes price, volume, 24h change).
   * Applies optional category filtering, sorting, and limit after fetching.
   * Each venue reads its own global snapshot when one is configured: it is
   * HyperLiquid's complete source and adds metadata to Lighter's rows. In
   * aggregated mode every venue does this inside the fan-out, and each falls
   * back to its provider independently. Direct HyperLiquid provider data also
   * gets legacy Terminal metadata enrichment when no snapshot applies.
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.params - Optional filter/sort/limit params.
   * @param options.context - The service context for dependencies.
   * @returns The result of the operation.
   */
  async getMarketDataWithPrices(options: {
    provider: PerpsProvider;
    params?: GetMarketDataWithPricesParams;
    context: ServiceContext;
  }): Promise<PerpsMarketData[]> {
    const { provider, params, context } = options;
    const { globalSnapshots } = context;
    // Legacy Terminal metadata is HyperLiquid-specific. Aggregated and
    // direct non-HyperLiquid results must retain their own venue metadata.
    const enrichLegacyTerminalMetadata = provider.protocolId === 'hyperliquid';
    const traceId = uuidv4();
    let traceData: { success: boolean; error?: string } | undefined;

    try {
      this.#deps.tracer.trace({
        name: PerpsTraceNames.GetMarketDataWithPrices,
        id: traceId,
        op: PerpsTraceOperations.Operation,
        tags: {
          provider: context.tracingContext.provider,
          isTestnet: String(context.tracingContext.isTestnet),
          ...(params?.categories && {
            categoryCount: String(params.categories.length),
          }),
        },
      });

      let markets: PerpsMarketData[];
      if (provider instanceof AggregatedPerpsProvider) {
        markets = await provider.getMarketDataWithPrices(
          async (providerId, venue) =>
            this.#readVenueMarketData(
              venue,
              this.#snapshotContextFor(context, providerId),
              false,
            ),
        );
        // The fan-out drops a venue whose read saw a context change, so the
        // remaining rows could describe a context that is no longer current.
        if (
          Object.values(globalSnapshots ?? {}).some(
            (snapshot) => !snapshot.isCurrent(),
          )
        ) {
          throw new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE);
        }
      } else {
        const read = await this.#readVenueMarketData(
          provider,
          this.#snapshotContextFor(context, provider.protocolId),
          enrichLegacyTerminalMetadata,
        );
        if (Array.isArray(read)) {
          markets = read;
        } else {
          markets =
            Date.now() < read.expiresAt
              ? read.markets
              : await read.getFallback();
        }
        // Direct rows carry their venue like aggregated rows do, so saved
        // watchlist and recent references keep it.
        const { protocolId } = provider;
        if (isPerpsProviderType(protocolId)) {
          markets = markets.map((market) =>
            market.providerId ? market : { ...market, providerId: protocolId },
          );
        }
      }

      const filtered = applyMarketFilters(markets, params);

      traceData = { success: true };
      return filtered;
    } catch (error) {
      const errorMessage =
        error instanceof Error
          ? error.message
          : PERPS_ERROR_CODES.MARKETS_FAILED;

      this.#deps.logger.error(
        ensureError(error, 'MarketDataService.getMarketDataWithPrices'),
        {
          tags: {
            feature: PERPS_CONSTANTS.FeatureName,
            provider: context.tracingContext.provider,
            network: context.tracingContext.isTestnet ? 'testnet' : 'mainnet',
          },
          context: {
            name: context.errorContext.controller,
            data: {
              method: context.errorContext.method,
              params,
            },
          },
        },
      );

      traceData = {
        success: false,
        error: errorMessage,
      };

      throw error;
    } finally {
      this.#deps.tracer.endTrace({
        name: PerpsTraceNames.GetMarketDataWithPrices,
        id: traceId,
        data: traceData,
      });
    }
  }

  /**
   * Get available DEXs (HIP-3 support required)
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.params - The operation parameters.
   * @param options.context - The service context for dependencies.
   * @returns The result of the operation.
   */
  async getAvailableDexs(options: {
    provider: PerpsProvider;
    params?: GetAvailableDexsParams;
    context: ServiceContext;
  }): Promise<string[]> {
    const { provider, params } = options;

    try {
      if (!provider.getAvailableDexs) {
        throw new Error('Provider does not support HIP-3 DEXs');
      }

      return await provider.getAvailableDexs(params);
    } catch (error) {
      this.#deps.logger.error(
        ensureError(error, 'MarketDataService.getAvailableDexs'),
        {
          context: {
            name: 'MarketDataService.getAvailableDexs',
            data: { params },
          },
        },
      );
      throw error;
    }
  }

  /**
   * Fetch historical candle data for charting
   * Handles full orchestration: tracing, error logging, state management, and provider delegation
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.symbol - The trading pair symbol.
   * @param options.interval - The candle interval period.
   * @param options.limit - Maximum number of items to fetch.
   * @param options.endTime - End timestamp in milliseconds.
   * @param options.context - The service context for dependencies.
   * @returns The result of the operation.
   */
  async fetchHistoricalCandles(options: {
    provider: PerpsProvider;
    symbol: string;
    interval: CandlePeriod;
    limit?: number;
    endTime?: number;
    providerId?: PerpsProviderType;
    context: ServiceContext;
  }): Promise<CandleData> {
    const {
      provider,
      symbol,
      interval,
      limit = 100,
      endTime,
      providerId,
      context,
    } = options;
    const traceId = uuidv4();
    let traceData: { success: boolean; error?: string } | undefined;

    try {
      this.#deps.tracer.trace({
        name: PerpsTraceNames.FetchHistoricalCandles,
        id: traceId,
        op: PerpsTraceOperations.Operation,
        tags: {
          provider: context.tracingContext.provider,
          isTestnet: String(context.tracingContext.isTestnet),
          symbol,
          interval,
        },
      });

      if (!provider.fetchHistoricalCandles) {
        throw new Error('Historical candles not supported by provider');
      }

      const result = await provider.fetchHistoricalCandles({
        symbol,
        interval,
        limit,
        endTime,
        providerId,
      });

      traceData = { success: true };
      return result;
    } catch (error) {
      const errorMessage =
        error instanceof Error
          ? error.message
          : 'Failed to fetch historical candles';

      // Expected cancellation — skip Sentry and state updates
      if (!isAbortError(error)) {
        this.#deps.logger.error(
          ensureError(error, 'MarketDataService.fetchHistoricalCandles'),
          {
            tags: {
              feature: PERPS_CONSTANTS.FeatureName,
              provider: context.tracingContext.provider,
              network: context.tracingContext.isTestnet ? 'testnet' : 'mainnet',
            },
            context: {
              name: context.errorContext.controller,
              data: {
                method: context.errorContext.method,
                symbol,
                interval,
                limit,
                endTime,
              },
            },
          },
        );

        // Update error state (if stateManager is provided)
        if (context.stateManager) {
          context.stateManager.update((state) => {
            state.lastError = errorMessage;
            state.lastUpdateTimestamp = Date.now();
          });
        }
      }

      traceData = {
        success: false,
        error: errorMessage,
      };

      throw error;
    } finally {
      this.#deps.tracer.endTrace({
        name: PerpsTraceNames.FetchHistoricalCandles,
        id: traceId,
        data: traceData,
      });
    }
  }

  /**
   * Calculate liquidation price for a position
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.params - The operation parameters.
   * @param options.context - The service context for dependencies.
   * @returns The result of the operation.
   */
  async calculateLiquidationPrice(options: {
    provider: PerpsProvider;
    params: LiquidationPriceParams;
    context: ServiceContext;
  }): Promise<string> {
    const { provider, params } = options;

    try {
      return await provider.calculateLiquidationPrice(params);
    } catch (error) {
      this.#deps.logger.error(
        ensureError(error, 'MarketDataService.calculateLiquidationPrice'),
        {
          context: {
            name: 'MarketDataService.calculateLiquidationPrice',
            data: { params },
          },
        },
      );
      throw error;
    }
  }

  /**
   * Project the position that would remain after a proposed order.
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.params - Live position plus the proposed order.
   * @param options.context - The service context for dependencies.
   * @returns Discriminated preview of the resulting position.
   */
  async previewPositionModify(options: {
    provider: PerpsProvider;
    params: PositionModifyPreviewParams;
    context: ServiceContext;
  }): Promise<PositionModifyPreviewResult> {
    const { provider, params } = options;

    try {
      return await provider.previewPositionModify(params);
    } catch (error) {
      this.#deps.logger.error(
        ensureError(error, 'MarketDataService.previewPositionModify'),
        {
          context: {
            name: 'MarketDataService.previewPositionModify',
            data: { params },
          },
        },
      );
      throw error;
    }
  }

  /**
   * Estimate the liquidation price of the Cross position an order would
   * leave. Never rejects: a provider without the estimate, or one that
   * throws, gives `{ status: 'unavailable', reason: 'provider' }`.
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.params - The proposed Cross order.
   * @returns The typed estimate.
   */
  async estimateCrossLiquidation(options: {
    provider: PerpsProvider;
    params: EstimateCrossLiquidationParams;
  }): Promise<CrossLiquidationEstimate> {
    const { provider, params } = options;
    if (!provider.estimateCrossLiquidation) {
      return { status: 'unavailable', reason: 'provider' };
    }
    try {
      return await provider.estimateCrossLiquidation(params);
    } catch (error) {
      this.#deps.logger.error(
        ensureError(error, 'MarketDataService.estimateCrossLiquidation'),
        {
          context: {
            name: 'MarketDataService.estimateCrossLiquidation',
            data: { params },
          },
        },
      );
      return { status: 'unavailable', reason: 'provider' };
    }
  }

  /**
   * Calculate maintenance margin for a position
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.params - The operation parameters.
   * @param options.context - The service context for dependencies.
   * @returns The result of the operation.
   */
  async calculateMaintenanceMargin(options: {
    provider: PerpsProvider;
    params: MaintenanceMarginParams;
    context: ServiceContext;
  }): Promise<number> {
    const { provider, params } = options;

    try {
      return await provider.calculateMaintenanceMargin(params);
    } catch (error) {
      this.#deps.logger.error(
        ensureError(error, 'MarketDataService.calculateMaintenanceMargin'),
        {
          context: {
            name: 'MarketDataService.calculateMaintenanceMargin',
            data: { params },
          },
        },
      );
      throw error;
    }
  }

  /**
   * Get maximum leverage for an asset
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.asset - The asset identifier.
   * @param options.providerId - Optional route for an aggregated provider.
   * @param options.context - The service context for dependencies.
   * @returns The result of the operation.
   */
  async getMaxLeverage(options: {
    provider: PerpsProvider;
    asset: string;
    providerId?: PerpsProviderType;
    context: ServiceContext;
  }): Promise<number> {
    const { provider, asset, providerId } = options;

    try {
      return providerId === undefined
        ? await provider.getMaxLeverage(asset)
        : await provider.getMaxLeverage(asset, providerId);
    } catch (error) {
      this.#deps.logger.error(
        ensureError(error, 'MarketDataService.getMaxLeverage'),
        {
          context: {
            name: 'MarketDataService.getMaxLeverage',
            data: { asset },
          },
        },
      );
      throw error;
    }
  }

  /**
   * Calculate fees for an order
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.params - The operation parameters.
   * @param options.context - The service context for dependencies.
   * @returns The result of the operation.
   */
  async calculateFees(options: {
    provider: PerpsProvider;
    params: FeeCalculationParams;
    context: ServiceContext;
  }): Promise<FeeCalculationResult> {
    const { provider, params, context } = options;

    try {
      const fees = await provider.calculateFees(params);

      // Re-price the MetaMask component from the unified resolution, which the
      // controller computed against this quote's own order notional. The
      // provider only knows the discount the last submit pushed into it, so
      // without this a partial subscription blend would be quoted at a rate the
      // order does not actually pay.
      const priced = applyFeeResolution({
        fees,
        resolution: context.feeResolution,
        amount: params.amount,
        chargesBuilderFee: fees.chargesMetamaskBuilderFee,
        metamaskFeeFloorRate: fees.metamaskFeeFloorRate,
        metamaskFeeCapRate: fees.metamaskFeeCapRate,
      });

      return {
        ...priced,
        ...(context.subscriptionFeeWaiver && {
          subscription: context.subscriptionFeeWaiver,
        }),
      };
    } catch (error) {
      this.#deps.logger.error(
        ensureError(error, 'MarketDataService.calculateFees'),
        {
          context: {
            name: 'MarketDataService.calculateFees',
            data: { params },
          },
        },
      );
      throw error;
    }
  }

  /**
   * Validate an order before placement
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.params - The operation parameters.
   * @param options.context - The service context for dependencies.
   * @returns The result of the operation.
   */
  async validateOrder(options: {
    provider: PerpsProvider;
    params: OrderParams;
    context: ServiceContext;
  }): Promise<{ isValid: boolean; error?: string }> {
    const { provider, params } = options;

    try {
      return await provider.validateOrder(params);
    } catch (error) {
      this.#deps.logger.error(
        ensureError(error, 'MarketDataService.validateOrder'),
        {
          context: {
            name: 'MarketDataService.validateOrder',
            data: { params },
          },
        },
      );
      throw error;
    }
  }

  /**
   * Validate a position close request
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.params - The operation parameters.
   * @param options.context - The service context for dependencies.
   * @returns The result of the operation.
   */
  async validateClosePosition(options: {
    provider: PerpsProvider;
    params: ClosePositionParams;
    context: ServiceContext;
  }): Promise<{ isValid: boolean; error?: string }> {
    const { provider, params } = options;

    try {
      return await provider.validateClosePosition(params);
    } catch (error) {
      this.#deps.logger.error(
        ensureError(error, 'MarketDataService.validateClosePosition'),
        {
          context: {
            name: 'MarketDataService.validateClosePosition',
            data: { params },
          },
        },
      );
      throw error;
    }
  }

  /**
   * Get supported withdrawal routes (synchronous)
   * Note: This method doesn't log errors to avoid needing context for a synchronous getter
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @returns The result of the operation.
   */
  getWithdrawalRoutes(options: { provider: PerpsProvider }): AssetRoute[] {
    const { provider } = options;

    try {
      return provider.getWithdrawalRoutes();
    } catch {
      // Silent fail - withdrawal routes are not critical
      return [];
    }
  }

  /**
   * Get block explorer URL (synchronous)
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.address - The wallet address.
   * @returns The result of the operation.
   */
  getBlockExplorerUrl(options: {
    provider: PerpsProvider;
    address?: string;
  }): string {
    const { provider, address } = options;
    return provider.getBlockExplorerUrl(address);
  }

  /**
   * Merge Terminal API metadata into provider-sourced PerpsMarketData.
   * For each market, if the terminal metadata map contains an entry for its
   * symbol, override name/description/marketType and attach
   * keywords/tags/categories. Unmatched markets keep their provider-sourced
   * values.
   *
   * @param markets - Markets from the provider.
   * @param metadata - Per-symbol metadata from the Terminal API.
   * @returns Enriched market data array.
   */
  #enrichWithTerminalMetadata(
    markets: PerpsMarketData[],
    metadata: Map<string, TerminalAssetMetadata>,
  ): PerpsMarketData[] {
    return markets.map((market) => {
      const meta = metadata.get(market.symbol);
      if (!meta) {
        return market;
      }

      return {
        ...market,
        ...(meta.name !== undefined && { name: meta.name }),
        ...(meta.description !== undefined && {
          description: meta.description,
        }),
        ...(meta.marketType !== undefined && { marketType: meta.marketType }),
        ...(meta.keywords !== undefined && { keywords: meta.keywords }),
        ...(meta.tags !== undefined && { tags: meta.tags }),
        ...(meta.categories !== undefined && { categories: meta.categories }),
        ...(meta.listedAt !== undefined && { listedAt: meta.listedAt }),
      };
    });
  }
}
