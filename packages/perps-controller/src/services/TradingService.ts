import { assertExhaustive } from '@metamask/type-utils';
import { BigNumber } from 'bignumber.js';
import { v4 as uuidv4 } from 'uuid';

import {
  PERPS_EVENT_PROPERTY,
  PERPS_EVENT_VALUE,
} from '../constants/eventNames.js';
import { isTPSLOrder } from '../constants/orderTypes.js';
import { PerpsMeasurementName } from '../constants/performanceMetrics.js';
import {
  CHASE_ORDER_CONFIG,
  ORDER_SLIPPAGE_CONFIG,
  PERPS_CONSTANTS,
} from '../constants/perpsConfig.js';
import {
  createTpslLegReplaceUnsupportedError,
  OrderDiscoveryError,
  PerpsControllerError,
} from '../errors.js';
import { PERPS_ERROR_CODES } from '../perpsErrorCodes.js';
import { AggregatedPerpsProvider } from '../providers/AggregatedPerpsProvider.js';
import { isPerpsProviderType } from '../routing/isPerpsProviderType.js';
import {
  PerpsAnalyticsEvent,
  PerpsTraceNames,
  PerpsTraceOperations,
} from '../types/index.js';
import type {
  BatchCancelChase,
  Order,
  PerpsProvider,
  PerpsProviderType,
  OrderParams,
  OrderResult,
  EditOrderParams,
  CancelOrderParams,
  CancelOrderResult,
  CancelOrdersParams,
  CancelOrdersResult,
  ClosePositionParams,
  ClosePositionsParams,
  ClosePositionsResult,
  Position,
  CrossMarginTrackingData,
  MarginMode,
  TrackingData,
  UpdatePositionTPSLParams,
  ReplacePositionTPSLLegParams,
  PerpsAnalyticsProperties,
  PerpsPlatformDependencies,
  PerpsFeeResolution,
  PerpsTraceStatus,
  WaitingChaseSettled,
} from '../types/index.js';
import { batchRouteRefusal, resolveBatchRoute } from '../utils/batchRoute.js';
import type { ResolvedBatchRoute } from '../utils/batchRoute.js';
import { resolveCancelSelection } from '../utils/cancelOrders.js';
import { resolveCloseSelection } from '../utils/closePositions.js';
import type { CloseSelection } from '../utils/closePositions.js';
import {
  PERPS_ERROR_ACTION,
  PERPS_ERROR_OPERATION,
  createPerpsErrorContext,
  getProviderErrorCause,
  wasProviderErrorReported,
} from '../utils/errorContext.js';
import type {
  PerpsErrorTags,
  PerpsLoggerOptions,
} from '../utils/errorContext.js';
import { ensureError } from '../utils/errorUtils.js';
import { hasFeeSetter } from '../utils/feeSupport.js';
import { captureScaleOrderParams } from '../utils/lighterScaleOrders.js';
import {
  isLimitExecutionOrderType,
  isStrategyOrderType,
  SCALE_ORDER_COUNT,
} from '../utils/orderTypes.js';
import { toPositionTpslLegPrices } from '../utils/positionProtection.js';
import { environmentTypeProperty } from './environmentTypeProperty.js';
import {
  resolveBatchFailureErrorMessage,
  resolveFailureErrorMessage,
  resolveSettledBatchFailureErrorMessage,
} from './failureErrorMessage.js';
import type { RewardsIntegrationService } from './RewardsIntegrationService.js';
import type { ServiceContext } from './ServiceContext.js';

/**
 * Whether a `placeOrder` result is a waiting Chase: the strategy was accepted
 * but no child has rested, so the venue has accepted nothing yet. Read from
 * the result's explicit `placement` discriminant, never from an empty
 * `childOrderIds` — absence of that field means the IDs are unknown, not
 * zero, and other providers report a filled Chase with no remaining children.
 *
 * @param result - The transaction result to check.
 * @param params - The order parameters the result came from.
 * @returns True when the result is a waiting Chase handle.
 */
const isWaitingChaseResult = (
  result: OrderResult | null | undefined,
  params: Pick<OrderParams, 'orderType'>,
): result is OrderResult & { orderId: string; placement: 'waiting' } =>
  result?.success === true &&
  params.orderType === 'chase' &&
  result.placement === 'waiting' &&
  typeof result.orderId === 'string';

/**
 * The data-lake report closure `placeOrder` and the close paths receive.
 */
type ReportOrderToDataLake = (params: {
  action: 'open' | 'close';
  symbol: string;
  providerId?: PerpsProviderType;
  slPrice?: number;
  tpPrice?: number;
}) => Promise<{ success: boolean; error?: string }>;

/**
 * A waiting Chase registered for its first venue acceptance, pushed by the
 * provider through `handleWaitingChaseSettled`.
 */
type WaitingChaseWatch = {
  params: OrderParams;
  result: OrderResult;
  /** Submit start, for the completion duration of the executed event. */
  startedAt: number;
  marginType?: MarginMode;
  providerId?: PerpsProviderType;
  context: ServiceContext;
  reportOrderToDataLake: ReportOrderToDataLake;
};

/**
 * Controller-level dependencies for TradingService.
 * These are singletons that don't change per-call, injected once via setControllerDependencies().
 */
export type TradingServiceControllerDeps = {
  rewardsIntegrationService: RewardsIntegrationService;
};

/**
 * Subset of tracking data carrying discovery attribution, hl_fee_rate, and the
 * optional UI surface shared across trade/close/cancel/risk events, plus the
 * cross margin context. Both {@link TrackingData} and {@link TPSLTrackingData}
 * satisfy this shape.
 */
type AttributionTrackingData = Pick<
  TrackingData,
  | 'entryPoint'
  | 'discoverySource'
  | 'perpDiscoverySource'
  | 'hlFeeRate'
  | 'environmentType'
> &
  CrossMarginTrackingData;

/** A close selection that reaches at least one venue or position. */
type NonEmptyCloseSelection = Exclude<CloseSelection, { kind: 'none' }>;

/**
 * Whether a write failed because the signer could not sign it (a locked
 * keyring or account signer, or an unavailable or rejected agent). The user
 * retries it; it is not an error to report.
 *
 * @param error - The provider result error.
 * @returns True for `KEYRING_LOCKED`.
 */
function isSignerUnavailable(error: string | undefined): boolean {
  return error === PERPS_ERROR_CODES.KEYRING_LOCKED;
}

/**
 * Flip results that are expected account or signer states, not defects.
 * A locked keyring is retried by the user. A missing exchange account is the
 * pre-account state already kept out of error reporting by the provider.
 *
 * @param error - The provider result error.
 * @returns True for `KEYRING_LOCKED` and `EXCHANGE_ACCOUNT_NOT_FOUND`.
 */
function isSilentFlipResult(error: string | undefined): boolean {
  return (
    isSignerUnavailable(error) ||
    error === PERPS_ERROR_CODES.EXCHANGE_ACCOUNT_NOT_FOUND
  );
}

/**
 * Convert an operation result into the bounded terminal trace status that
 * platform adapters map to their tracing SDK.
 *
 * @param success - Whether the traced operation completed successfully.
 * @returns The terminal trace status.
 */
function getTraceStatus(success: boolean | undefined): PerpsTraceStatus {
  return success === true ? 'ok' : 'error';
}

/**
 * Key a market by venue and symbol. The same symbol can trade on two venues
 * with different margin types, so a batch must not collapse them.
 *
 * @param providerId - The venue the market trades on.
 * @param symbol - The market symbol.
 * @returns A key unique to that venue and market.
 */
function marginKey(providerId: string, symbol: string): string {
  return JSON.stringify([providerId, symbol]);
}

/**
 * TradingService
 *
 * Handles trading operations with fee discount management.
 * Controller is responsible for analytics, state management, and tracing.
 *
 * Instance-based service with constructor injection of platform dependencies.
 * Controller-level dependencies (RewardsController, NetworkController, etc.)
 * are injected via setControllerDependencies() after construction.
 */
export class TradingService {
  /**
   * Platform dependencies for logging, metrics, etc.
   */
  readonly #deps: PerpsPlatformDependencies;

  /**
   * Controller-level dependencies for fee discount calculation.
   * Set via setControllerDependencies() after construction.
   */
  #controllerDeps: TradingServiceControllerDeps | null = null;

  /** Serializes provider fee context so concurrent orders cannot share it. */
  #feeContextTail: Promise<void> = Promise.resolve();

  /** Waiting Chases registered for their first venue acceptance, keyed by
   * handle. The provider pushes the outcome once — first rest, or end
   * without resting — which settles and drops the entry. */
  readonly #waitingChases = new Map<string, WaitingChaseWatch>();

  /** Settle pushes that arrived before their watch registered, keyed by
   * handle; registration consumes them. */
  readonly #earlySettlements = new Map<string, WaitingChaseSettled>();

  /**
   * Retain a settlement whose watch had not registered yet, bounded so a
   * placement that never completes cannot grow the map.
   *
   * @param event - The settlement that arrived early.
   */
  #retainEarlySettlement(event: WaitingChaseSettled): void {
    this.#earlySettlements.set(event.handle, event);
    while (
      this.#earlySettlements.size > CHASE_ORDER_CONFIG.EarlySettlementRetention
    ) {
      const oldest = this.#earlySettlements.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.#earlySettlements.delete(oldest);
    }
  }

  /**
   * Create a new TradingService instance
   *
   * @param deps - Platform dependencies for logging, metrics, etc.
   */
  constructor(deps: PerpsPlatformDependencies) {
    this.#deps = deps;
  }

  /**
   * Set controller-level dependencies for fee discount calculation.
   * Called by PerpsController after construction to inject singleton dependencies.
   *
   * @param controllerDeps - Controller-level dependencies (RewardsController, etc.)
   */
  setControllerDependencies(
    controllerDeps: TradingServiceControllerDeps,
  ): void {
    this.#controllerDeps = controllerDeps;
  }

  /**
   * Error context helper for consistent logging
   *
   * @param context - The active service context.
   * @param method - The method name.
   * @param errorTags - Bounded tags used by error dashboards.
   * @param additionalContext - The additional context value.
   * @returns The resulting string value.
   */
  #getErrorContext(
    context: ServiceContext,
    method: string,
    errorTags: PerpsErrorTags,
    additionalContext?: Record<string, unknown>,
  ): PerpsLoggerOptions {
    return createPerpsErrorContext({
      contextName: 'TradingService',
      method,
      provider: context.tracingContext.provider,
      network: context.tracingContext.isTestnet ? 'testnet' : 'mainnet',
      errorTags,
      data: additionalContext,
    });
  }

  /**
   * Build the cross margin properties: `margin_type` plus the optional account
   * context the caller measured. Each property is only included when known, so
   * an unknown margin type is omitted rather than guessed.
   *
   * @param trackingData - Optional tracking data carried on the operation params.
   * @param marginType - Margin type the service itself knows (the order's
   * `marginMode` or the live position's `leverage.type`). It wins over
   * `trackingData.marginType`, which is only a caller-supplied fallback.
   * @returns The cross margin properties to merge into an analytics event.
   */
  #buildMarginProperties(
    trackingData?: CrossMarginTrackingData,
    marginType?: MarginMode,
  ): PerpsAnalyticsProperties {
    const properties: PerpsAnalyticsProperties = {};
    const resolvedMarginType = marginType ?? trackingData?.marginType;
    if (resolvedMarginType !== undefined) {
      properties[PERPS_EVENT_PROPERTY.MARGIN_TYPE] = resolvedMarginType;
    }
    if (trackingData?.marginRatio !== undefined) {
      properties[PERPS_EVENT_PROPERTY.MARGIN_RATIO] = trackingData.marginRatio;
    }
    if (trackingData?.accountLeverage !== undefined) {
      properties[PERPS_EVENT_PROPERTY.ACCOUNT_LEVERAGE] =
        trackingData.accountLeverage;
    }
    if (trackingData?.crossNotionalUsd !== undefined) {
      properties[PERPS_EVENT_PROPERTY.CROSS_NOTIONAL_USD] =
        trackingData.crossNotionalUsd;
    }
    if (trackingData?.isolatedNotionalUsd !== undefined) {
      properties[PERPS_EVENT_PROPERTY.ISOLATED_NOTIONAL_USD] =
        trackingData.isolatedNotionalUsd;
    }
    return properties;
  }

  /**
   * Build discovery/attribution properties shared across trade/close/cancel/risk
   * events, plus the cross margin properties. Each property is only included
   * when present so that, in particular, hl_fee_rate is omitted entirely when
   * unavailable.
   *
   * @param trackingData - Optional tracking data carried on the operation params.
   * @param marginType - Margin type the service itself knows; it wins over
   * `trackingData.marginType`.
   * @returns The attribution properties to merge into an analytics event.
   */
  #buildAttributionProperties(
    trackingData?: AttributionTrackingData,
    marginType?: MarginMode,
  ): PerpsAnalyticsProperties {
    const properties: PerpsAnalyticsProperties = {
      ...this.#buildMarginProperties(trackingData, marginType),
    };
    if (trackingData?.entryPoint !== undefined) {
      properties[PERPS_EVENT_PROPERTY.ENTRY_POINT] = trackingData.entryPoint;
    }
    if (trackingData?.discoverySource !== undefined) {
      properties[PERPS_EVENT_PROPERTY.DISCOVERY_SOURCE] =
        trackingData.discoverySource;
    }
    if (trackingData?.perpDiscoverySource !== undefined) {
      properties[PERPS_EVENT_PROPERTY.PERP_DISCOVERY_SOURCE] =
        trackingData.perpDiscoverySource;
    }
    if (trackingData?.hlFeeRate !== undefined) {
      properties[PERPS_EVENT_PROPERTY.HL_FEE_RATE] = trackingData.hlFeeRate;
    }
    Object.assign(
      properties,
      environmentTypeProperty(trackingData?.environmentType),
    );
    return properties;
  }

  /**
   * Build normalized slippage and failure properties without removing the
   * existing raw error message used by current analytics dashboards.
   *
   * @param trackingData - Optional caller-provided slippage context.
   * @param result - Provider result, when available.
   * @param error - Thrown provider error, when available.
   * @returns Slippage and normalized failure properties.
   */
  #buildSlippageProperties(
    trackingData?: TrackingData,
    result?: OrderResult | null,
    error?: Error,
  ): PerpsAnalyticsProperties {
    const properties: PerpsAnalyticsProperties = {};

    if (trackingData?.maxSlippageBps !== undefined) {
      properties[PERPS_EVENT_PROPERTY.MAX_SLIPPAGE_PCT] =
        trackingData.maxSlippageBps / 100;
    }
    if (trackingData?.maxSlippageSource !== undefined) {
      properties[PERPS_EVENT_PROPERTY.MAX_SLIPPAGE_SOURCE] =
        trackingData.maxSlippageSource;
    }
    if (trackingData?.estimatedSlippageBps !== undefined) {
      properties[PERPS_EVENT_PROPERTY.ESTIMATED_SLIPPAGE_PCT] =
        trackingData.estimatedSlippageBps / 100;
    }

    const errorCode =
      result?.errorCode ??
      (error instanceof PerpsControllerError ? error.errorCode : undefined);
    const errorDetails =
      result?.errorDetails ??
      (error instanceof PerpsControllerError ? error.errorDetails : undefined);

    if (errorCode !== undefined) {
      properties[PERPS_EVENT_PROPERTY.FAILURE_REASON] = errorCode;
    }
    if (
      errorDetails?.code === PERPS_ERROR_CODES.PRICE_MOVED &&
      Number.isFinite(errorDetails.priceDeltaBps)
    ) {
      properties[PERPS_EVENT_PROPERTY.PRICE_DELTA_BPS] =
        errorDetails.priceDeltaBps;
    }

    return properties;
  }

  /**
   * Build properties that identify the submitted order intent.
   *
   * @param params - Order parameters containing placement type and reduce-only intent.
   * @returns Properties shared by every trade lifecycle event.
   */
  #buildTradeIntentProperties(
    params: Pick<OrderParams, 'orderType' | 'reduceOnly'>,
  ): PerpsAnalyticsProperties {
    return {
      [PERPS_EVENT_PROPERTY.ORDER_TYPE]: params.orderType,
      [PERPS_EVENT_PROPERTY.REDUCE_ONLY]: params.reduceOnly === true,
    };
  }

  /**
   * Emit a transaction event with status=submitted before the provider round-trip.
   * Fired for trade, close, cancel and risk-management operations.
   *
   * @param event - The analytics event name to emit.
   * @param properties - Additional event properties (asset, attribution, etc.).
   */
  #trackSubmitted(
    event: PerpsAnalyticsEvent,
    properties: PerpsAnalyticsProperties,
  ): void {
    this.#deps.metrics.trackPerpsEvent(event, {
      [PERPS_EVENT_PROPERTY.STATUS]: PERPS_EVENT_VALUE.STATUS.SUBMITTED,
      ...properties,
    });
  }

  /**
   * Build the property set of a trade-transaction result event.
   *
   * @param options - The transaction inputs.
   * @param options.result - The transaction result to check.
   * @param options.error - The error that occurred.
   * @param options.params - The operation parameters.
   * @param options.duration - Time from submit start to the result.
   * @param options.marginType - The order's margin mode.
   * @param options.errorMessage - The resolved failure message of a thrown
   * placement; a returned failure resolves its own from the result.
   * @returns The event properties, without emitting them.
   */
  #buildTradeResultProperties(options: {
    result: OrderResult | null;
    error?: Error;
    params: OrderParams;
    duration: number;
    marginType?: MarginMode;
    errorMessage?: string;
  }): PerpsAnalyticsProperties {
    const { result, error, params, duration, marginType, errorMessage } =
      options;

    const status =
      result?.success === true
        ? PERPS_EVENT_VALUE.STATUS.EXECUTED
        : PERPS_EVENT_VALUE.STATUS.FAILED;

    // A known zero fill can still represent accepted resting exposure.
    // Keep execution quantities intact on the receipt and partial-fill event.
    const trackedFillSize =
      result?.filledSize !== undefined &&
      new BigNumber(result.filledSize).isZero()
        ? (result.acceptedSize ?? result.filledSize)
        : result?.filledSize;
    const trackedOrderSize = parseFloat(
      trackedFillSize ??
        result?.acceptedSize ??
        result?.submittedSize ??
        params.size,
    );

    // Build base properties
    const properties: PerpsAnalyticsProperties = {
      [PERPS_EVENT_PROPERTY.STATUS]: status,
      [PERPS_EVENT_PROPERTY.ASSET]: params.symbol,
      [PERPS_EVENT_PROPERTY.DIRECTION]: params.isBuy
        ? PERPS_EVENT_VALUE.DIRECTION.LONG
        : PERPS_EVENT_VALUE.DIRECTION.SHORT,
      ...this.#buildTradeIntentProperties(params),
      ...this.#buildSlippageProperties(params.trackingData, result, error),
      [PERPS_EVENT_PROPERTY.LEVERAGE]: parseFloat(String(params.leverage ?? 1)),
      [PERPS_EVENT_PROPERTY.ORDER_SIZE]: trackedOrderSize,
      [PERPS_EVENT_PROPERTY.COMPLETION_DURATION]: duration,
    };

    // Add optional properties
    if (params.trackingData?.marginUsed !== undefined) {
      properties[PERPS_EVENT_PROPERTY.MARGIN_USED] =
        params.trackingData.marginUsed;
    }
    if (params.trackingData?.totalFee !== undefined) {
      properties[PERPS_EVENT_PROPERTY.FEES] = params.trackingData.totalFee;
    }
    if (result?.averagePrice ?? params.trackingData?.marketPrice) {
      properties[PERPS_EVENT_PROPERTY.ASSET_PRICE] = result?.averagePrice
        ? parseFloat(result.averagePrice)
        : params.trackingData?.marketPrice;
    }
    // Trigger limit placements carry a real limit price too, so the companion
    // property must not go missing when order_type is stop_limit/take_profit_limit.
    const limitPrice = result?.weightedAverageLimitPrice ?? params.price;
    if (
      limitPrice &&
      (result?.weightedAverageLimitPrice ||
        isLimitExecutionOrderType(params.orderType))
    ) {
      properties[PERPS_EVENT_PROPERTY.LIMIT_PRICE] = parseFloat(limitPrice);
    }
    if (params.trackingData?.source) {
      properties[PERPS_EVENT_PROPERTY.SOURCE] = params.trackingData.source;
    }
    if (params.trackingData?.chartLibrary) {
      properties[PERPS_EVENT_PROPERTY.CHART_LIBRARY] =
        params.trackingData.chartLibrary;
    }
    if (params.trackingData?.tradeAction) {
      properties[PERPS_EVENT_PROPERTY.ACTION] = params.trackingData.tradeAction;
    }
    // Pay with any token: trade_with_token (boolean); when true, include mm_pay_token_selected and mm_pay_network_selected; when false (Perps balance), include mm_pay_token_selected: "Perps Balance"
    properties[PERPS_EVENT_PROPERTY.TRADE_WITH_TOKEN] =
      params.trackingData?.tradeWithToken === true;
    if (params.trackingData?.tradeWithToken === true) {
      if (params.trackingData.mmPayTokenSelected !== undefined) {
        properties[PERPS_EVENT_PROPERTY.MM_PAY_TOKEN_SELECTED] =
          params.trackingData.mmPayTokenSelected;
      }
      if (params.trackingData.mmPayNetworkSelected !== undefined) {
        properties[PERPS_EVENT_PROPERTY.MM_PAY_NETWORK_SELECTED] =
          params.trackingData.mmPayNetworkSelected;
      }
    } else if (params.trackingData !== undefined) {
      properties[PERPS_EVENT_PROPERTY.MM_PAY_TOKEN_SELECTED] =
        PERPS_EVENT_VALUE.MM_PAY_TOKEN.PERPS_BALANCE;
    }

    // Calculate order value in USD (size * price)
    const assetPrice = result?.averagePrice
      ? parseFloat(result.averagePrice)
      : params.trackingData?.marketPrice;
    let orderValuePrice = assetPrice;
    if (!result?.averagePrice && result?.weightedAverageLimitPrice) {
      orderValuePrice = parseFloat(result.weightedAverageLimitPrice);
    }
    if (orderValuePrice && trackedOrderSize) {
      properties[PERPS_EVENT_PROPERTY.ORDER_VALUE] =
        trackedOrderSize * orderValuePrice;
    }

    // Add success-specific properties
    if (status === PERPS_EVENT_VALUE.STATUS.EXECUTED) {
      if (params.trackingData?.metamaskFee !== undefined) {
        properties[PERPS_EVENT_PROPERTY.METAMASK_FEE] =
          params.trackingData.metamaskFee;
      }
      if (params.trackingData?.metamaskFeeRate !== undefined) {
        properties[PERPS_EVENT_PROPERTY.METAMASK_FEE_RATE] =
          params.trackingData.metamaskFeeRate;
      }
      if (params.trackingData?.feeDiscountPercentage !== undefined) {
        properties[PERPS_EVENT_PROPERTY.DISCOUNT_PERCENTAGE] =
          params.trackingData.feeDiscountPercentage;
      }
      if (params.trackingData?.estimatedPoints !== undefined) {
        properties[PERPS_EVENT_PROPERTY.ESTIMATED_REWARDS] =
          params.trackingData.estimatedPoints;
      }
      if (params.takeProfitPrice) {
        properties[PERPS_EVENT_PROPERTY.TAKE_PROFIT_PRICE] = parseFloat(
          params.takeProfitPrice,
        );
      }
      if (params.stopLossPrice) {
        properties[PERPS_EVENT_PROPERTY.STOP_LOSS_PRICE] = parseFloat(
          params.stopLossPrice,
        );
      }
    } else {
      // Add failure-specific properties
      properties[PERPS_EVENT_PROPERTY.ERROR_MESSAGE] =
        errorMessage ?? resolveFailureErrorMessage('place_order', { result });
    }

    if (params.trackingData?.vipTier !== undefined) {
      properties[PERPS_EVENT_PROPERTY.VIP_TIER] = params.trackingData.vipTier;
    }
    if (params.trackingData?.vipDiscount !== undefined) {
      properties[PERPS_EVENT_PROPERTY.VIP_DISCOUNT] =
        params.trackingData.vipDiscount;
    }

    if (
      params.trackingData?.abTests &&
      Object.keys(params.trackingData.abTests).length > 0
    ) {
      properties[PERPS_EVENT_PROPERTY.AB_TESTS] = params.trackingData.abTests;
    }

    // Propagate discovery attribution + hl_fee_rate + margin type
    Object.assign(
      properties,
      this.#buildAttributionProperties(params.trackingData, marginType),
    );

    return properties;
  }

  /**
   * Track order result analytics event (success or failure). A waiting Chase
   * emits nothing: its only submission event is the `submitted` one emitted
   * before the provider call, and its executed boundary, if it ever rests,
   * is reported by `handleWaitingChaseSettled`.
   *
   * @param options - The configuration options.
   * @param options.result - The transaction result to check.
   * @param options.error - The error that occurred.
   * @param options.params - The operation parameters.
   * @param options.context - The service context for dependencies.
   * @param options.duration - Optional time duration.
   * @param options.marginType - The order's margin mode.
   * @param options.errorMessage - The resolved failure message of a thrown
   * placement.
   */
  #trackOrderResult(options: {
    result: OrderResult | null;
    error?: Error;
    params: OrderParams;
    context: ServiceContext;
    duration: number;
    marginType?: MarginMode;
    errorMessage?: string;
  }): void {
    const { result, error, params, duration, marginType, errorMessage } =
      options;

    if (isWaitingChaseResult(result, params)) {
      return;
    }

    const properties = this.#buildTradeResultProperties({
      result,
      error,
      params,
      duration,
      marginType,
      errorMessage,
    });

    // Emit an additional partially filled trade event when the fill is partial,
    // mirroring the close path so the fill's partiality is visible in analytics
    // rather than hidden behind a status=executed event. Classification is based
    // on the provider's accepted size, falling back to its final submitted size
    // when no accepted-size distinction applies. This avoids counting rejected
    // Scale rungs as unfilled exposure. Both values are post-normalization, so a
    // complete fill of the normalized size must not look partial. When the
    // provider reports neither value we do not classify rather than guess from
    // params.size. The partial event mirrors the close schema: order_size =
    // accepted size, amount_filled = filled, remaining = the rest.
    // Compare and subtract the decimal size strings with arbitrary-precision
    // math (BigNumber): routing them through parseFloat can introduce
    // binary-float artifacts that collapse distinct values (misclassifying the
    // fill) or leave e-17 dust in remaining_amount. Only convert to Number for
    // the emitted analytics values, after the exact decimal subtraction.
    const acceptedSizeString = result?.acceptedSize ?? result?.submittedSize;
    const acceptedSize =
      acceptedSizeString === undefined
        ? undefined
        : new BigNumber(acceptedSizeString);
    const filledSize =
      result?.filledSize === undefined
        ? undefined
        : new BigNumber(result.filledSize);
    if (
      result?.success === true &&
      acceptedSize !== undefined &&
      filledSize !== undefined &&
      acceptedSize.isFinite() &&
      filledSize.isFinite() &&
      filledSize.gt(0) &&
      filledSize.lt(acceptedSize)
    ) {
      const partialProperties: PerpsAnalyticsProperties = {
        ...properties,
        [PERPS_EVENT_PROPERTY.STATUS]:
          PERPS_EVENT_VALUE.STATUS.PARTIALLY_FILLED,
        [PERPS_EVENT_PROPERTY.ORDER_SIZE]: acceptedSize.toNumber(),
        [PERPS_EVENT_PROPERTY.AMOUNT_FILLED]: filledSize.toNumber(),
        [PERPS_EVENT_PROPERTY.REMAINING_AMOUNT]: acceptedSize
          .minus(filledSize)
          .toNumber(),
      };
      if (result.weightedAverageLimitPrice !== undefined) {
        const acceptedOrderValue = acceptedSize.times(
          result.weightedAverageLimitPrice,
        );
        if (acceptedOrderValue.isFinite()) {
          partialProperties[PERPS_EVENT_PROPERTY.ORDER_VALUE] =
            acceptedOrderValue.toNumber();
        }
      }
      this.#deps.metrics.trackPerpsEvent(
        PerpsAnalyticsEvent.TradeTransaction,
        partialProperties,
      );
    }

    this.#deps.metrics.trackPerpsEvent(
      PerpsAnalyticsEvent.TradeTransaction,
      properties,
    );
  }

  /**
   * Settle a waiting Chase's outcome, pushed by the provider.
   *
   * Only a confirmed first rest earns an executed event and an open report.
   * A session that ended or can no longer be observed releases its watch.
   *
   * @param event - The settle push from the provider.
   */
  handleWaitingChaseSettled(event: WaitingChaseSettled): void {
    const watch = this.#waitingChases.get(event.handle);
    if (!watch) {
      // The watch may still be propagating through `placeOrder`'s wrappers:
      // suspension can release the placement waiter before the result
      // finishes, so a settlement can arrive before registration. Retain it;
      // registration consumes it.
      this.#retainEarlySettlement(event);
      return;
    }
    this.#waitingChases.delete(event.handle);
    if (event.outcome !== 'rested') {
      return;
    }

    this.#deps.metrics.trackPerpsEvent(
      PerpsAnalyticsEvent.TradeTransaction,
      this.#buildTradeResultProperties({
        result: { ...watch.result, childOrderIds: [event.restingOrderId] },
        params: watch.params,
        duration: this.#deps.performance.now() - watch.startedAt,
        marginType: watch.marginType,
      }),
    );
    this.#reportOpenOrderToDataLake({
      params: watch.params,
      providerId: watch.providerId,
      context: watch.context,
      reportOrderToDataLake: watch.reportOrderToDataLake,
    });
  }

  /**
   * Handle successful order placement (state updates, analytics, data lake reporting)
   *
   * @param options - The configuration options.
   * @param options.params - The operation parameters.
   * @param options.providerId - The venue the placement was routed to.
   * @param options.context - The service context for dependencies.
   * @param options.reportOrderToDataLake - The report order to data lake value.
   * @param options.deferDataLakeReport - True for a waiting Chase, whose
   * "open" report moves to its first rest.
   */
  async #handleOrderSuccess(options: {
    params: OrderParams;
    providerId?: PerpsProviderType;
    context: ServiceContext;
    reportOrderToDataLake: ReportOrderToDataLake;
    deferDataLakeReport?: boolean;
  }): Promise<void> {
    const { params, providerId, context, reportOrderToDataLake } = options;

    // Update state on success
    if (context.stateManager) {
      context.stateManager.update((state) => {
        state.lastUpdateTimestamp = Date.now();
      });
    }

    // Save executed trade configuration for this market, keyed by the venue
    // the placement was routed to
    if (params.leverage && context.saveTradeConfiguration) {
      context.saveTradeConfiguration(
        params.symbol,
        params.leverage,
        params.providerId,
      );
    }

    // Report to data lake (fire-and-forget with retry), unless the report is
    // deferred: a waiting Chase reports "open" at its first rest, the same
    // point its executed event fires.
    if (!options.deferDataLakeReport) {
      this.#reportOpenOrderToDataLake({
        params,
        providerId,
        context,
        reportOrderToDataLake,
      });
    }
  }

  /**
   * Report an opened order to the data lake (fire-and-forget with retry).
   *
   * @param options - The report inputs.
   * @param options.params - The order parameters.
   * @param options.providerId - The venue the order was routed to.
   * @param options.context - The service context for dependencies.
   * @param options.reportOrderToDataLake - The report order to data lake value.
   */
  #reportOpenOrderToDataLake(options: {
    params: OrderParams;
    providerId?: PerpsProviderType;
    context: ServiceContext;
    reportOrderToDataLake: ReportOrderToDataLake;
  }): void {
    const { params, providerId, context, reportOrderToDataLake } = options;

    reportOrderToDataLake({
      action: 'open',
      symbol: params.symbol,
      ...(providerId === undefined ? {} : { providerId }),
      slPrice: params.stopLossPrice
        ? parseFloat(params.stopLossPrice)
        : undefined,
      tpPrice: params.takeProfitPrice
        ? parseFloat(params.takeProfitPrice)
        : undefined,
    }).catch((error) => {
      this.#deps.logger.error(
        ensureError(error, 'TradingService.handleOrderSuccess'),
        this.#getErrorContext(
          context,
          context.errorContext.method,
          {
            operation: PERPS_ERROR_OPERATION.OrderManagement,
            action: PERPS_ERROR_ACTION.PlaceOrder,
          },
          {
            operation: 'reportOrderToDataLake',
            symbol: params.symbol,
          },
        ),
      );
    });
  }

  /**
   * Execute a trading operation with fee discount context
   * Ensures fee discount is always cleared after operation (success or failure)
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.resolveFee - Resolves the fee after this operation acquires
   * the fee context, so an expiring candidate cannot go stale in the queue.
   * @param options.operation - The operation value.
   * @returns The result of the operation.
   */
  async #withFeeDiscount<TResult>(options: {
    provider: PerpsProvider;
    resolveFee: () => Promise<PerpsFeeResolution | undefined>;
    operation: () => Promise<TResult>;
  }): Promise<TResult> {
    const { provider, resolveFee, operation } = options;
    return this.#withFeeResolutions({
      provider,
      resolveFees: async () => [{ resolution: await resolveFee() }],
      operation,
    });
  }

  /**
   * Execute a trading operation with one or more venue fee resolutions set.
   *
   * A write that reaches one venue sets a single, unscoped resolution. A
   * fan-out write through an aggregating provider sets one per venue, so each
   * venue charges the fee priced for its own part of the write. Every
   * resolution is cleared after the operation, success or failure.
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.resolveFees - Resolves the fees after this operation
   * acquires the fee context, so an expiring candidate cannot go stale in the
   * queue. An entry without a `providerId` applies to the whole provider.
   * @param options.operation - The operation value.
   * @returns The result of the operation.
   */
  async #withFeeResolutions<TResult>(options: {
    provider: PerpsProvider;
    resolveFees: () => Promise<
      {
        providerId?: PerpsProviderType;
        resolution: PerpsFeeResolution | undefined;
      }[]
    >;
    operation: () => Promise<TResult>;
  }): Promise<TResult> {
    const { provider, resolveFees, operation } = options;
    const previous = this.#feeContextTail;
    let release: () => void = () => undefined;
    this.#feeContextTail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;

    try {
      const feeResolutions = await resolveFees();
      for (const { providerId, resolution } of feeResolutions) {
        if (provider.setUserFeeResolution) {
          if (providerId === undefined) {
            provider.setUserFeeResolution(resolution);
          } else {
            provider.setUserFeeResolution(resolution, providerId);
          }
        } else if (provider.setUserFeeDiscount) {
          provider.setUserFeeDiscount(resolution?.discountBips);
        }
        if (resolution) {
          this.#deps.debugLogger.log(
            'TradingService: Fee resolution set in provider',
            {
              providerId,
              feeDiscountBips: resolution.discountBips,
              feeSource: resolution.source,
            },
          );
        }
      }

      // Execute the operation
      return await operation();
    } finally {
      // Always clear discount context, even on exception. An unscoped clear
      // reaches every venue a scoped resolution was set on.
      if (provider.setUserFeeResolution) {
        provider.setUserFeeResolution(undefined);
      } else if (provider.setUserFeeDiscount) {
        provider.setUserFeeDiscount(undefined);
      }
      this.#deps.debugLogger.log(
        'TradingService: Fee resolution cleared from provider',
      );
      release();
    }
  }

  /**
   * Place a new order with full orchestration
   * Handles tracing, fee discounts, state management, analytics, and data lake reporting
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.params - The operation parameters.
   * @param options.context - The service context for dependencies.
   * @param options.reportOrderToDataLake - The report order to data lake value.
   * @returns The result of the operation.
   */
  async placeOrder(options: {
    provider: PerpsProvider;
    params: OrderParams;
    context: ServiceContext;
    reportOrderToDataLake: ReportOrderToDataLake;
  }): Promise<OrderResult> {
    const { provider, context, reportOrderToDataLake } = options;
    let params = { ...options.params };
    try {
      params = captureScaleOrderParams(params);
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === PERPS_ERROR_CODES.ORDER_SCALE_PREVIEW_STALE
      ) {
        return {
          success: false,
          error: PERPS_ERROR_CODES.ORDER_SCALE_PREVIEW_STALE,
        };
      }
      throw error;
    }
    const traceId = uuidv4();
    const startTime = this.#deps.performance.now();
    let traceData:
      | {
          success: boolean;
          error?: string;
          orderId?: string;
          reason?: 'error' | 'late_success' | 'late_error';
        }
      | undefined;
    let orderSubmissionThresholdTimeoutId:
      | ReturnType<typeof setTimeout>
      | undefined;
    let didExceedOrderSubmissionThreshold = false;

    const paymentToken =
      params.trackingData?.tradeWithToken === true
        ? (params.trackingData.mmPayTokenSelected ?? 'unknown_token')
        : 'perps_balance';

    // The mode the order will open in, for analytics. It starts as what the
    // order names and is resolved inside the try block.
    let marginType: MarginMode | undefined = params.marginMode;
    // Resolved alongside the order and awaited for the terminal event.
    let marginTypePromise: Promise<MarginMode | undefined> | undefined;

    try {
      this.#deps.tracer.addBreadcrumb({
        category: 'perps',
        message: 'Order execution started',
        level: 'info',
        data: {
          pay_token_symbol: paymentToken,
          market: params.symbol,
          orderType: params.orderType,
        },
      });

      // Start trace for the entire operation
      this.#deps.tracer.trace({
        name: PerpsTraceNames.PlaceOrder,
        id: traceId,
        op: PerpsTraceOperations.OrderSubmission,
        tags: {
          provider: context.tracingContext.provider,
          orderType: params.orderType,
          market: params.symbol,
          leverage: String(params.leverage ?? 1),
          isTestnet: String(context.tracingContext.isTestnet),
          pay_token_symbol: paymentToken,
        },
        data: {
          isBuy: params.isBuy,
          orderPrice: params.price ?? '',
          pay_token_symbol: paymentToken,
        },
      });

      this.#deps.debugLogger.log(
        'TradingService: Submitting order to provider',
        {
          symbol: params.symbol,
          orderType: params.orderType,
          isBuy: params.isBuy,
          size: params.size,
          leverage: params.leverage,
          hasTP: Boolean(params.takeProfitPrice),
          hasSL: Boolean(params.stopLossPrice),
        },
      );

      // An order that names no mode opens in the open position's mode, and in
      // isolated when the market is flat. Both providers apply that same
      // default, so mirror it. The lookup runs alongside the order rather than
      // ahead of it, so a positions read never delays the submission. The
      // submitted event carries only what the order names or the caller
      // supplied; the resolved type goes on the terminal event.
      marginTypePromise = this.#resolveMarginType({
        provider,
        context,
        symbol: params.symbol,
        providerId: params.providerId,
        explicit: params.marginMode,
        trackingData: params.trackingData,
        flatDefault: PERPS_EVENT_VALUE.MARGIN_TYPE.ISOLATED,
      });

      // Emit submitted event before the provider round-trip
      this.#trackSubmitted(PerpsAnalyticsEvent.TradeTransaction, {
        [PERPS_EVENT_PROPERTY.ASSET]: params.symbol,
        [PERPS_EVENT_PROPERTY.DIRECTION]: params.isBuy
          ? PERPS_EVENT_VALUE.DIRECTION.LONG
          : PERPS_EVENT_VALUE.DIRECTION.SHORT,
        ...this.#buildTradeIntentProperties(params),
        [PERPS_EVENT_PROPERTY.LEVERAGE]: parseFloat(
          String(params.leverage ?? 1),
        ),
        ...this.#buildSlippageProperties(params.trackingData),
        ...this.#buildAttributionProperties(params.trackingData, marginType),
      });

      // Observational threshold: when the provider round-trip exceeds
      // PlaceOrderTimeoutMs we tag the trace and emit a breadcrumb, but we
      // intentionally do NOT cancel the in-flight order. Cancelling client-side
      // (e.g. Promise.race rejection) does not stop the provider request, so a
      // race-based timeout would let the UI mark an order as failed while
      // HyperLiquid could still accept it. Instead, we always await
      // provider.placeOrder(params) to terminal completion and surface
      // late completions via trace `reason: 'late_success' | 'late_error'`.
      orderSubmissionThresholdTimeoutId = setTimeout(() => {
        didExceedOrderSubmissionThreshold = true;
        this.#deps.tracer.addBreadcrumb({
          category: 'perps',
          message: 'Order submission exceeded threshold (still pending)',
          level: 'warning',
          data: {
            thresholdMs: PERPS_CONSTANTS.PlaceOrderTimeoutMs,
            pay_token_symbol: paymentToken,
            market: params.symbol,
            orderType: params.orderType,
          },
        });
        this.#deps.debugLogger.log(
          'TradingService: Order submission exceeded threshold (still pending)',
          {
            thresholdMs: PERPS_CONSTANTS.PlaceOrderTimeoutMs,
            symbol: params.symbol,
            orderType: params.orderType,
          },
        );
      }, PERPS_CONSTANTS.PlaceOrderTimeoutMs);
      const result = await this.#withFeeDiscount({
        provider,
        resolveFee: async () => {
          const feeResolution = await this.#calculateFeeDiscountWithMeasurement(
            this.#resolveOrderNotionalUsd(params),
            provider,
            context,
            params.providerId,
          );
          this.#deps.debugLogger.log(
            'TradingService: Fee resolution calculated',
            {
              feeDiscountBips: feeResolution?.discountBips,
              feeSource: feeResolution?.source,
              hasDiscount: feeResolution?.discountBips !== undefined,
            },
          );
          return feeResolution;
        },
        operation: () => provider.placeOrder(params),
      });
      if (orderSubmissionThresholdTimeoutId !== undefined) {
        clearTimeout(orderSubmissionThresholdTimeoutId);
        orderSubmissionThresholdTimeoutId = undefined;
      }

      this.#deps.debugLogger.log('TradingService: Provider response received', {
        success: result.success,
        orderId: result.orderId,
        error: result.error,
        didExceedOrderSubmissionThreshold,
      });

      // Update state and handle success/failure
      const completionDuration = this.#deps.performance.now() - startTime;

      marginType =
        marginTypePromise === undefined ? marginType : await marginTypePromise;
      if (result.success) {
        // Handle success: state updates, data lake reporting
        const executedVenue =
          result.providerId ?? params.providerId ?? provider.protocolId;
        const routedProviderId = isPerpsProviderType(executedVenue)
          ? executedVenue
          : undefined;
        const waiting = isWaitingChaseResult(result, params);
        if (waiting) {
          // Registered before the await: the provider may settle the session
          // while `#handleOrderSuccess` runs, and its push must find the
          // entry. One submitted event went out before the call; the
          // executed boundary and the data-lake report wait for the
          // session's first rest, pushed once by the provider through the
          // callback wired by the controller; an end without resting drops
          // the entry. A settlement that arrived while the result was still
          // propagating is consumed here.
          this.#waitingChases.set(result.orderId, {
            params,
            result,
            startedAt: startTime,
            marginType,
            providerId: routedProviderId,
            context,
            reportOrderToDataLake,
          });
          const early = this.#earlySettlements.get(result.orderId);
          if (early) {
            this.#earlySettlements.delete(result.orderId);
            this.handleWaitingChaseSettled(early);
          }
        }
        await this.#handleOrderSuccess({
          params,
          providerId: routedProviderId,
          context,
          reportOrderToDataLake,
          // A waiting Chase reports "open" at its first rest, with its
          // executed event.
          deferDataLakeReport: waiting,
        });
        traceData = {
          success: true,
          orderId: result.orderId ?? '',
          ...(didExceedOrderSubmissionThreshold
            ? { reason: 'late_success' as const }
            : {}),
        };

        // Invalidate standalone caches so external hooks (e.g., usePerpsPositionForAsset) refresh
        this.#deps.cacheInvalidator.invalidate({ cacheType: 'positions' });
        this.#deps.cacheInvalidator.invalidate({ cacheType: 'accountState' });
      } else {
        traceData = {
          success: false,
          reason: didExceedOrderSubmissionThreshold ? 'late_error' : 'error',
          error: result.error ?? 'Unknown error',
        };
      }

      // Track analytics (success or failure). A waiting Chase emits no
      // result event: its outcome arrives as the provider's settle push
      // (see `handleWaitingChaseSettled`).
      if (!isWaitingChaseResult(result, params)) {
        this.#trackOrderResult({
          result,
          params,
          context,
          duration: completionDuration,
          marginType,
        });
      }

      return result;
    } catch (error) {
      const completionDuration = this.#deps.performance.now() - startTime;

      // Track analytics for exception
      marginType =
        marginTypePromise === undefined ? marginType : await marginTypePromise;
      this.#trackOrderResult({
        result: null,
        error: error instanceof Error ? error : undefined,
        params,
        context,
        duration: completionDuration,
        marginType,
        errorMessage: resolveFailureErrorMessage('place_order', {
          thrown: error,
        }),
      });

      // withFeeDiscount handles fee discount cleanup automatically

      this.#deps.logger.error(
        ensureError(error, 'TradingService.placeOrder'),
        this.#getErrorContext(
          context,
          context.errorContext.method,
          {
            operation: PERPS_ERROR_OPERATION.OrderManagement,
            action: PERPS_ERROR_ACTION.PlaceOrder,
          },
          {
            symbol: params.symbol,
            orderType: params.orderType,
          },
        ),
      );

      traceData = {
        success: false,
        reason: didExceedOrderSubmissionThreshold ? 'late_error' : 'error',
        error: error instanceof Error ? error.message : 'Unknown error',
      };
      throw error;
    } finally {
      if (orderSubmissionThresholdTimeoutId !== undefined) {
        clearTimeout(orderSubmissionThresholdTimeoutId);
      }
      // Always end trace on exit (success or failure)
      this.#deps.tracer.endTrace({
        name: PerpsTraceNames.PlaceOrder,
        id: traceId,
        status: getTraceStatus(traceData?.success),
        data: traceData,
      });
    }
  }

  /**
   * Load position data with performance measurement
   *
   * @param options - The configuration options.
   * @param options.symbol - The trading pair symbol.
   * @param options.context - The service context for dependencies.
   * @param options.provider - The provider the write will be submitted through,
   * used to narrow the read to positions that route can reach. Omit for a
   * read-only lookup that does not precede a write.
   * @param options.providerId - Explicit route, when the caller supplied one.
   * @returns The result of the operation.
   */
  async #loadPositionData(options: {
    symbol: string;
    context: ServiceContext;
    provider?: PerpsProvider;
    providerId?: PerpsProviderType;
  }): Promise<Position | undefined> {
    const { symbol, context, provider, providerId } = options;

    const positionLoadStart = this.#deps.performance.now();
    try {
      const positions = context.getPositions
        ? await context.getPositions()
        : [];
      // Matching on symbol alone can pick another provider's position when two
      // providers list the same market, so a routed write narrows first.
      const candidates = provider
        ? this.#positionsForWriteRoute({ positions, provider, providerId })
        : positions;
      const position = candidates.find((pos) => pos.symbol === symbol);

      this.#deps.tracer.setMeasurement(
        PerpsMeasurementName.PerpsGetPositionsOperation,
        this.#deps.performance.now() - positionLoadStart,
        'millisecond',
      );

      return position;
    } catch (error) {
      this.#deps.debugLogger.log(
        'TradingService: Could not get position data for tracking',
        error instanceof Error ? error.message : String(error),
      );
      return undefined;
    }
  }

  /**
   * Read the account's open positions for analytics. Never throws: analytics
   * must not take down a trade, so an unreadable account reads as no positions.
   *
   * @param context - The service context for dependencies.
   * @returns The open positions, or none when they cannot be read.
   */
  async #loadPositions(context: ServiceContext): Promise<Position[]> {
    try {
      const positions = context.getPositions
        ? await context.getPositions()
        : [];
      return Array.isArray(positions) ? positions : [];
    } catch (error) {
      this.#deps.debugLogger.log(
        'TradingService: Could not get positions for margin type tracking',
        error instanceof Error ? error.message : String(error),
      );
      return [];
    }
  }

  /**
   * Read the margin mode the venue currently binds to a market, which covers a
   * market that has resting orders but no position. Never throws.
   *
   * @param options - The configuration options.
   * @param options.provider - The provider to ask.
   * @param options.symbol - The market symbol.
   * @param options.providerId - Explicit route, when the caller supplied one.
   * @returns The locked margin mode, or undefined when nothing locks it or it
   * cannot be read.
   */
  async #readMarginModeLock(options: {
    provider: PerpsProvider;
    symbol: string;
    providerId?: PerpsProviderType;
  }): Promise<MarginMode | undefined> {
    const { provider, symbol, providerId } = options;
    if (!provider.getMarginModeLock) {
      return undefined;
    }
    try {
      const lock = await provider.getMarginModeLock({
        symbol,
        ...(providerId === undefined ? {} : { providerId }),
      });
      return lock.status === 'locked' ? lock.marginMode : undefined;
    } catch (error) {
      this.#deps.debugLogger.log(
        'TradingService: Could not read margin mode lock for tracking',
        error instanceof Error ? error.message : String(error),
      );
      return undefined;
    }
  }

  /**
   * Resolve the margin type to stamp on an analytics event. A source the
   * service can see wins over a caller-supplied value, in this order: the mode
   * the order names, the open position's mode, the caller's
   * `trackingData.marginType`, the venue's margin-mode lock (when asked to read
   * it), then the mode a flat market opens in. Never throws.
   *
   * @param options - The configuration options.
   * @param options.provider - The provider the operation goes through.
   * @param options.context - The service context for dependencies.
   * @param options.symbol - The market symbol.
   * @param options.providerId - Explicit route, when the caller supplied one.
   * @param options.explicit - The mode the order names outright.
   * @param options.position - The market's position, when the caller already
   * has it.
   * @param options.loadPosition - Whether to look the position up when
   * `position` is absent. Defaults to true.
   * @param options.trackingData - Caller-supplied fallback.
   * @param options.readLock - Whether to ask the venue which mode the market is
   * locked to, for markets that only have resting orders.
   * @param options.flatDefault - The mode a market with no position opens in.
   * @returns The margin type, or undefined when it is not known.
   */
  async #resolveMarginType(options: {
    provider: PerpsProvider;
    context: ServiceContext;
    symbol: string;
    providerId?: PerpsProviderType;
    explicit?: MarginMode;
    position?: Position;
    loadPosition?: boolean;
    trackingData?: CrossMarginTrackingData;
    readLock?: boolean;
    flatDefault?: MarginMode;
  }): Promise<MarginMode | undefined> {
    const { provider, context, symbol, providerId } = options;
    if (options.explicit !== undefined) {
      return options.explicit;
    }

    const position =
      options.position ??
      (options.loadPosition === false
        ? undefined
        : await this.#loadPositionData({
            symbol,
            context,
            provider,
            providerId,
          }));
    if (position?.leverage?.type !== undefined) {
      return position.leverage.type;
    }

    if (options.trackingData?.marginType !== undefined) {
      return options.trackingData.marginType;
    }

    if (options.readLock === true) {
      const locked = await this.#readMarginModeLock({
        provider,
        symbol,
        providerId,
      });
      if (locked !== undefined) {
        return locked;
      }
    }

    return options.flatDefault;
  }

  /**
   * Collapse the margin types of the items in a batch into one value.
   *
   * @param marginTypes - The margin type of each item, undefined when unknown.
   * @returns The shared margin type, or undefined when the batch is empty,
   * mixed, or any item's type is unknown. A mixed batch has no single
   * `margin_type`, so it is omitted rather than guessed.
   */
  #uniformMarginType(
    marginTypes: readonly (MarginMode | undefined)[],
  ): MarginMode | undefined {
    const [first] = marginTypes;
    return first !== undefined && marginTypes.every((type) => type === first)
      ? first
      : undefined;
  }

  /**
   * Resolve the margin type of each market a batch acts on. Markets are keyed
   * by venue as well as symbol, so the same symbol on two venues gets its own
   * type and lock read.
   *
   * @param options - The configuration options.
   * @param options.provider - The provider the batch goes through.
   * @param options.context - The service context for dependencies.
   * @param options.targets - The markets, with their venue when known.
   * @returns The margin type by `marginKey`. Markets whose type is unknown are
   * absent.
   */
  async #resolveBatchMarginTypes(options: {
    provider: PerpsProvider;
    context: ServiceContext;
    targets: readonly { symbol: string; providerId?: PerpsProviderType }[];
  }): Promise<Map<string, MarginMode>> {
    const { provider, context, targets } = options;
    const positions = await this.#loadPositions(context);
    const marginTypes = new Map<string, MarginMode>();
    const unresolved = new Map<
      string,
      { symbol: string; providerId?: PerpsProviderType }
    >();

    for (const { symbol, providerId } of targets) {
      const key = marginKey(providerId ?? provider.protocolId, symbol);
      if (marginTypes.has(key) || unresolved.has(key)) {
        continue;
      }
      const position = positions.find(
        (candidate) =>
          candidate.symbol === symbol &&
          (candidate.providerId ?? provider.protocolId) ===
            (providerId ?? provider.protocolId),
      );
      if (position?.leverage?.type === undefined) {
        unresolved.set(key, { symbol, providerId });
      } else {
        marginTypes.set(key, position.leverage.type);
      }
    }

    await Promise.all(
      [...unresolved].map(async ([key, { symbol, providerId }]) => {
        const locked = await this.#readMarginModeLock({
          provider,
          symbol,
          providerId,
        });
        if (locked !== undefined) {
          marginTypes.set(key, locked);
        }
      }),
    );
    return marginTypes;
  }

  /**
   * Calculate close position metrics
   *
   * @param position - The position value.
   * @param params - The operation parameters.
   * @param result - The transaction result to check.
   * @returns The result of the operation.
   */
  #calculateCloseMetrics(
    position: Position,
    params: ClosePositionParams,
    result: OrderResult,
  ): {
    direction: string;
    closePercentage: number;
    closeType: string;
    orderType: string;
    filledSize: number;
    requestedSize: number;
    isPartiallyFilled: boolean;
  } {
    const direction =
      parseFloat(position.size) > 0
        ? PERPS_EVENT_VALUE.DIRECTION.LONG
        : PERPS_EVENT_VALUE.DIRECTION.SHORT;

    const filledSize = result.filledSize ? parseFloat(result.filledSize) : 0;
    const requestedSize = params.size
      ? parseFloat(params.size)
      : Math.abs(parseFloat(position.size));
    const isPartiallyFilled = filledSize > 0 && filledSize < requestedSize;

    const orderType = params.orderType ?? PERPS_EVENT_VALUE.ORDER_TYPE.MARKET;
    const closePercentage = params.size
      ? (parseFloat(params.size) / Math.abs(parseFloat(position.size))) * 100
      : 100;
    const closeType =
      closePercentage === 100
        ? PERPS_EVENT_VALUE.CLOSE_TYPE.FULL
        : PERPS_EVENT_VALUE.CLOSE_TYPE.PARTIAL;

    return {
      direction,
      closePercentage,
      closeType,
      orderType,
      filledSize,
      requestedSize,
      isPartiallyFilled,
    };
  }

  /**
   * Build event properties for position close analytics
   *
   * @param position - The position value.
   * @param params - The operation parameters.
   * @param metrics - The metrics value.
   * @param metrics.direction - The sort direction.
   * @param metrics.closePercentage - The close percentage value.
   * @param metrics.closeType - The close type value.
   * @param metrics.orderType - The order type value.
   * @param metrics.requestedSize - The requested size value.
   * @param result - The transaction result to check.
   * @param status - The status value.
   * @param error - The thrown error, read for its structured slippage fields.
   * @param errorMessage - The resolved failure message of a failed close.
   * @returns The result of the operation.
   */
  #buildCloseEventProperties(
    position: Position,
    params: ClosePositionParams,
    metrics: {
      direction: string;
      closePercentage: number;
      closeType: string;
      orderType: string;
      requestedSize: number;
    },
    result: OrderResult | null,
    status: string,
    error?: Error,
    errorMessage?: string,
  ): Record<string, unknown> {
    // Effective leverage = positionUSD / marginUSD, rounded to 1 decimal place.
    // Computed from the live position rather than the configured leverage so it's
    // populated for every close, including TP/SL triggers.
    const positionUSD = Math.abs(parseFloat(position.positionValue));
    const marginUSD = parseFloat(position.marginUsed);
    const effectiveLeverage =
      Number.isFinite(positionUSD) &&
      Number.isFinite(marginUSD) &&
      marginUSD > 0
        ? Math.round((positionUSD / marginUSD) * 10) / 10
        : undefined;

    const baseProperties = {
      [PERPS_EVENT_PROPERTY.STATUS]: status,
      [PERPS_EVENT_PROPERTY.ASSET]: position.symbol,
      [PERPS_EVENT_PROPERTY.DIRECTION]: metrics.direction,
      [PERPS_EVENT_PROPERTY.ORDER_TYPE]: metrics.orderType,
      [PERPS_EVENT_PROPERTY.ORDER_SIZE]: metrics.requestedSize,
      [PERPS_EVENT_PROPERTY.CLOSE_TYPE]: metrics.closeType,
      [PERPS_EVENT_PROPERTY.OPEN_POSITION_SIZE]: Math.abs(
        parseFloat(position.size),
      ),
      [PERPS_EVENT_PROPERTY.PERCENTAGE_CLOSED]: metrics.closePercentage,
      ...(position.unrealizedPnl && {
        [PERPS_EVENT_PROPERTY.PNL_DOLLAR]: parseFloat(position.unrealizedPnl),
      }),
      ...(position.returnOnEquity && {
        [PERPS_EVENT_PROPERTY.PNL_PERCENT]:
          parseFloat(position.returnOnEquity) * 100,
      }),
      ...(params.trackingData?.totalFee !== undefined && {
        [PERPS_EVENT_PROPERTY.FEE]: params.trackingData.totalFee,
      }),
      ...(params.trackingData?.metamaskFee !== undefined && {
        [PERPS_EVENT_PROPERTY.METAMASK_FEE]: params.trackingData.metamaskFee,
      }),
      ...(params.trackingData?.metamaskFeeRate !== undefined && {
        [PERPS_EVENT_PROPERTY.METAMASK_FEE_RATE]:
          params.trackingData.metamaskFeeRate,
      }),
      ...(params.trackingData?.feeDiscountPercentage !== undefined && {
        [PERPS_EVENT_PROPERTY.DISCOUNT_PERCENTAGE]:
          params.trackingData.feeDiscountPercentage,
      }),
      ...(params.trackingData?.estimatedPoints !== undefined && {
        [PERPS_EVENT_PROPERTY.ESTIMATED_REWARDS]:
          params.trackingData.estimatedPoints,
      }),
      ...((params.trackingData?.marketPrice ?? result?.averagePrice) && {
        [PERPS_EVENT_PROPERTY.ASSET_PRICE]: result?.averagePrice
          ? parseFloat(result.averagePrice)
          : params.trackingData?.marketPrice,
      }),
      ...(params.orderType &&
        isLimitExecutionOrderType(params.orderType) &&
        params.price && {
          [PERPS_EVENT_PROPERTY.LIMIT_PRICE]: parseFloat(params.price),
        }),
      ...(params.trackingData?.receivedAmount !== undefined && {
        [PERPS_EVENT_PROPERTY.RECEIVED_AMOUNT]:
          params.trackingData.receivedAmount,
      }),
      ...(params.trackingData?.source && {
        [PERPS_EVENT_PROPERTY.SOURCE]: params.trackingData.source,
      }),
      ...(params.trackingData?.vipTier !== undefined && {
        [PERPS_EVENT_PROPERTY.VIP_TIER]: params.trackingData.vipTier,
      }),
      ...(params.trackingData?.vipDiscount !== undefined && {
        [PERPS_EVENT_PROPERTY.VIP_DISCOUNT]: params.trackingData.vipDiscount,
      }),
      ...this.#buildSlippageProperties(params.trackingData, result, error),
      // Effective leverage on close events
      ...(effectiveLeverage !== undefined && {
        [PERPS_EVENT_PROPERTY.LEVERAGE]: effectiveLeverage,
      }),
      // Discovery attribution + hl_fee_rate + margin type of the live position
      ...this.#buildAttributionProperties(
        params.trackingData,
        position.leverage?.type,
      ),
    };

    // Calculate and add order value in USD (size * price)
    const closeAssetPrice = result?.averagePrice
      ? parseFloat(result.averagePrice)
      : params.trackingData?.marketPrice;
    const orderValue =
      closeAssetPrice && metrics.requestedSize
        ? metrics.requestedSize * closeAssetPrice
        : undefined;

    // Add success-specific properties
    if (status === PERPS_EVENT_VALUE.STATUS.EXECUTED) {
      return {
        ...baseProperties,
        ...(orderValue !== undefined && {
          [PERPS_EVENT_PROPERTY.ORDER_VALUE]: orderValue,
        }),
      };
    }

    // Add error for failures
    return {
      ...baseProperties,
      ...(errorMessage !== undefined && {
        [PERPS_EVENT_PROPERTY.ERROR_MESSAGE]: errorMessage,
      }),
      ...(orderValue !== undefined && {
        [PERPS_EVENT_PROPERTY.ORDER_VALUE]: orderValue,
      }),
    };
  }

  /**
   * Track position close result analytics (consolidates all tracking logic)
   *
   * @param options - The configuration options.
   * @param options.position - The position value.
   * @param options.result - The transaction result to check.
   * @param options.error - The error that occurred.
   * @param options.params - The operation parameters.
   * @param options.context - The service context for dependencies.
   * @param options.duration - Optional time duration.
   * @param options.bulkActionId - Optional batch correlation id.
   * @param options.errorMessage - The resolved failure message of a thrown
   * close; a returned failure resolves its own from the result.
   */
  #trackPositionCloseResult(options: {
    position: Position | undefined;
    result: OrderResult | null;
    error?: Error;
    params: ClosePositionParams;
    context: ServiceContext;
    duration: number;
    bulkActionId?: string;
    errorMessage?: string;
  }): void {
    const { position, result, error, params, duration, bulkActionId } = options;
    const errorMessage =
      result?.success === true
        ? undefined
        : (options.errorMessage ??
          resolveFailureErrorMessage('close_position', { result }));

    // Bulk action correlation id for batch close events
    const bulkActionProps: PerpsAnalyticsProperties = bulkActionId
      ? { [PERPS_EVENT_PROPERTY.BULK_ACTION_ID]: bulkActionId }
      : {};

    if (!position) {
      // No local position record, yet closePosition already emitted a
      // submitted event and the close may still complete at the provider.
      // Emit a terminal (executed/failed) event so every submitted close has a
      // matching outcome, even without position-derived metrics.
      const status =
        result?.success === true
          ? PERPS_EVENT_VALUE.STATUS.EXECUTED
          : PERPS_EVENT_VALUE.STATUS.FAILED;

      this.#deps.metrics.trackPerpsEvent(
        PerpsAnalyticsEvent.PositionCloseTransaction,
        {
          [PERPS_EVENT_PROPERTY.STATUS]: status,
          [PERPS_EVENT_PROPERTY.ASSET]: params.symbol,
          [PERPS_EVENT_PROPERTY.ORDER_TYPE]:
            params.orderType ?? PERPS_EVENT_VALUE.ORDER_TYPE.MARKET,
          [PERPS_EVENT_PROPERTY.COMPLETION_DURATION]: duration,
          ...(errorMessage !== undefined && {
            [PERPS_EVENT_PROPERTY.ERROR_MESSAGE]: errorMessage,
          }),
          ...this.#buildSlippageProperties(params.trackingData, result, error),
          ...this.#buildAttributionProperties(params.trackingData),
          ...bulkActionProps,
        },
      );
      return;
    }

    // A thrown close has no OrderResult. Classify it from the requested size
    // the same way a returned failure is classified, so a partial request is
    // not reported as a full close.
    const metrics = this.#calculateCloseMetrics(
      position,
      params,
      result ?? { success: false },
    );

    // Track partially filled event if applicable
    if (result?.success && metrics.isPartiallyFilled) {
      const partialProperties = this.#buildCloseEventProperties(
        position,
        params,
        metrics,
        result,
        PERPS_EVENT_VALUE.STATUS.PARTIALLY_FILLED,
      );

      this.#deps.metrics.trackPerpsEvent(
        PerpsAnalyticsEvent.PositionCloseTransaction,
        {
          ...partialProperties,
          [PERPS_EVENT_PROPERTY.AMOUNT_FILLED]: metrics.filledSize,
          [PERPS_EVENT_PROPERTY.REMAINING_AMOUNT]:
            metrics.requestedSize - metrics.filledSize,
          [PERPS_EVENT_PROPERTY.COMPLETION_DURATION]: duration,
          ...bulkActionProps,
        },
      );
    }

    // Determine status
    const status =
      result?.success === true
        ? PERPS_EVENT_VALUE.STATUS.EXECUTED
        : PERPS_EVENT_VALUE.STATUS.FAILED;

    // Track main close event
    const eventProperties = this.#buildCloseEventProperties(
      position,
      params,
      metrics,
      result,
      status,
      error,
      errorMessage,
    );

    this.#deps.metrics.trackPerpsEvent(
      PerpsAnalyticsEvent.PositionCloseTransaction,
      {
        ...eventProperties,
        [PERPS_EVENT_PROPERTY.COMPLETION_DURATION]: duration,
        ...bulkActionProps,
      },
    );
  }

  /**
   * Handle data lake reporting (fire-and-forget)
   *
   * @param reportOrderToDataLake - The report order to data lake value.
   * @param symbol - The trading pair symbol.
   * @param context - The service context for dependencies.
   * @param providerId - The venue that executed the order, when known.
   */
  #handleDataLakeReporting(
    reportOrderToDataLake: ReportOrderToDataLake,
    symbol: string,
    context: ServiceContext,
    providerId?: PerpsProviderType,
  ): void {
    reportOrderToDataLake({
      action: 'close',
      symbol,
      ...(providerId === undefined ? {} : { providerId }),
    }).catch((error) => {
      this.#deps.logger.error(
        ensureError(error, 'TradingService.handleDataLakeReporting'),
        this.#getErrorContext(
          context,
          context.errorContext.method,
          {
            operation: PERPS_ERROR_OPERATION.PositionManagement,
            action: PERPS_ERROR_ACTION.ClosePosition,
          },
          {
            operation: 'reportOrderToDataLake',
            symbol,
          },
        ),
      );
    });
  }

  /**
   * Resolve the USD notional a batch close submits on each venue it reaches.
   *
   * A venue takes one builder context for its whole batch, so its fee is
   * resolved once against everything it closes rather than per position. The
   * selection mirrors execution: `targets` win and name exact
   * `(symbol, venue)` positions; otherwise the selected venue owns the whole
   * batch, including when a symbols filter is present. Each venue is priced against only its own positions, since
   * each applies its own fee to its own batch.
   *
   * Execution destinations are captured before reading positions. An unreadable
   * or unmatched venue keeps its own route with no notional, which the resolver
   * reads as "no notional to blend against", never another venue's fee scope.
   *
   * @param options - The configuration options.
   * @param options.selection - Which positions the batch will close.
   * @param options.provider - The provider that will submit the batch.
   * @param options.providerId - Explicit or pinned single-venue route.
   * @returns One entry per venue the batch reaches. `providerId` is omitted
   * only when the provider is not an aggregator.
   */
  async #resolveBatchCloseFeeRoutes(options: {
    selection: NonEmptyCloseSelection;
    providerId?: PerpsProviderType;
    provider: PerpsProvider;
  }): Promise<
    { providerId?: PerpsProviderType; notionalUsd: number | undefined }[]
  > {
    const { selection, provider, providerId } = options;
    const writeRoute = provider.getWriteProviderId?.(providerId);
    const venues =
      writeRoute !== undefined && selection.kind === 'targets'
        ? selection.targets.map((target) => target.providerId)
        : [writeRoute];
    const notionalByVenue = new Map<PerpsProviderType | undefined, number>(
      venues.map((venue) => [venue, 0]),
    );

    try {
      const positions =
        provider instanceof AggregatedPerpsProvider
          ? await provider.getPositionsForBatchClose(
              new Set(venues.filter(isPerpsProviderType)),
            )
          : await provider.getPositions({
              throwOnUnavailable: true,
              includeProtection: false,
            });
      // A direct provider's positions are untagged and all its own; an
      // aggregator tags each position with the venue that holds it.
      const venueOf = (position: Position): string =>
        position.providerId ?? writeRoute ?? provider.protocolId;

      let selected: Position[];
      switch (selection.kind) {
        case 'targets':
          selected = positions.filter((position) =>
            selection.targets.some(
              (target) =>
                target.symbol === position.symbol &&
                target.providerId === venueOf(position),
            ),
          );
          break;
        case 'all':
          selected = positions;
          break;
        case 'symbols':
          // A symbol list names no venue, so it is one write through the
          // default route: another venue's same-symbol position is not part of it.
          selected = this.#positionsForWriteRoute({
            positions,
            provider,
            providerId,
          }).filter((position) => selection.symbols.includes(position.symbol));
          break;
        default:
          assertExhaustive(selection);
      }

      for (const position of selected) {
        if (providerId !== undefined && venueOf(position) !== providerId) {
          continue;
        }
        // Only an aggregator can apply a venue-scoped resolution.
        const venue =
          writeRoute === undefined
            ? undefined
            : (position.providerId ?? writeRoute);
        const value = Math.abs(Number.parseFloat(position.positionValue));
        notionalByVenue.set(venue, (notionalByVenue.get(venue) ?? 0) + value);
      }
    } catch (error) {
      // Pricing the batch must never fail the close. Without a notional the
      // resolver withholds bounded waivers rather than spending an unknown amount.
      this.#deps.debugLogger.log(
        'TradingService: Could not price batch close for the fee resolver',
        {
          error: ensureError(error, 'TradingService.resolveBatchCloseFeeRoutes')
            .message,
        },
      );
    }
    return Array.from(notionalByVenue, ([venue, total]) => ({
      ...(venue === undefined ? {} : { providerId: venue }),
      notionalUsd: Number.isFinite(total) && total > 0 ? total : undefined,
    }));
  }

  /**
   * Keep only the positions a write through this route can actually touch.
   *
   * An aggregating provider reads positions from every active provider while a
   * write goes to one, so pricing a close against the unfiltered list can bill
   * against positions the call cannot close — and, when two providers list the
   * same symbol, can price one provider's position for a write submitted to
   * another. A provider that does not aggregate reports no write route and its
   * positions are all its own.
   *
   * @param options - The configuration options.
   * @param options.positions - Positions as read, possibly across providers.
   * @param options.provider - The provider the write will be submitted through.
   * @param options.providerId - Explicit route, when the caller supplied one.
   * @returns The positions that route can reach.
   */
  #positionsForWriteRoute(options: {
    positions: Position[];
    provider: PerpsProvider;
    providerId?: PerpsProviderType;
  }): Position[] {
    const { positions, provider, providerId } = options;
    const route = provider.getWriteProviderId?.(providerId);
    if (route === undefined) {
      return positions;
    }
    // A position carries its provider only when an aggregator injected one;
    // without that attribution there is nothing to filter on.
    return positions.filter(
      (position) =>
        position.providerId === undefined || position.providerId === route,
    );
  }

  /**
   * The position's USD value per unit of size.
   *
   * Used to price a partial close, which names a size but usually no price.
   *
   * @param position - The loaded position, when one was found.
   * @returns The per-unit price, or undefined when it cannot be derived.
   */
  #resolvePositionUnitPrice(
    position: Position | undefined,
  ): number | undefined {
    if (!position) {
      return undefined;
    }
    const value = Math.abs(Number.parseFloat(position.positionValue));
    const size = Math.abs(Number.parseFloat(position.size));
    if (!Number.isFinite(value) || !Number.isFinite(size) || size <= 0) {
      return undefined;
    }
    return value / size;
  }

  /**
   * Resolve an order's USD notional for the fee resolver.
   *
   * `usdAmount` is the hybrid model's source of truth and is preferred whenever
   * the caller supplied it. Otherwise the notional is `size × price`, taking the
   * best price available: an explicit limit price, then the caller's price
   * snapshot, then the live market price it was quoted against.
   *
   * Returns undefined when no price is available rather than guessing. The
   * resolver reads that as "no notional to blend against" and quotes the full
   * waiver rate — the same answer it gave before the notional was threaded
   * through, so an unpriceable order is no worse off than it was.
   *
   * @param params - The order-shaped parameters in scope at the call site.
   * @param params.size - Order size in base units, when known.
   * @param params.usdAmount - Order notional in USD, when the caller supplied it.
   * @param params.price - Limit price, when the placement carries one.
   * @param params.triggerPrice - Trigger level, for a placement that has no
   * limit price of its own.
   * @param params.currentPrice - Live market price the order was quoted against.
   * @param params.priceAtCalculation - Price snapshot taken when size was derived.
   * @param params.scaleMinPrice - Lowest rung of a Scale ladder, when the
   * placement is one.
   * @param params.scaleMaxPrice - Highest rung of a Scale ladder, when the
   * placement is one.
   * @param params.scaleNumOrders - Number of rungs in a Scale ladder, when
   * the placement supplies it.
   * @param params.scaleSkew - Optional linear size weighting across a Scale
   * ladder. A value above 1 puts more size on the highest-price rungs.
   * @returns The order notional in USD, or undefined when it cannot be priced.
   */
  #resolveOrderNotionalUsd(params: {
    size?: string;
    usdAmount?: string;
    price?: string;
    triggerPrice?: string;
    currentPrice?: number;
    priceAtCalculation?: number;
    scaleMinPrice?: string;
    scaleMaxPrice?: string;
    scaleNumOrders?: number;
    scaleSkew?: number;
  }): number | undefined {
    const usdAmount =
      params.usdAmount === undefined
        ? undefined
        : Number.parseFloat(params.usdAmount);
    if (
      usdAmount !== undefined &&
      Number.isFinite(usdAmount) &&
      usdAmount > 0
    ) {
      return usdAmount;
    }

    const size =
      params.size === undefined ? undefined : Number.parseFloat(params.size);
    if (size === undefined || !Number.isFinite(size) || size <= 0) {
      return undefined;
    }

    const limitPrice =
      params.price === undefined ? undefined : Number.parseFloat(params.price);
    // A trigger placement carries no limit price; the level it activates at is
    // the only price it states, so it prices the order.
    const triggerPrice =
      params.triggerPrice === undefined
        ? undefined
        : Number.parseFloat(params.triggerPrice);
    // A Scale ladder states no single price. For an even ladder the midpoint
    // is its average price, but a skew weights the rung sizes, so the midpoint
    // is no longer the ladder's notional price. Use the same linear weights as
    // `splitScaleSizes` when the caller supplies the rung count. The provider
    // rounds each rung onto its venue size grid later; this is the equivalent
    // weighted calculation before that bounded rounding, without making the
    // service depend on provider-specific market metadata.
    const scaleMinPrice =
      params.scaleMinPrice === undefined
        ? undefined
        : Number.parseFloat(params.scaleMinPrice);
    const scaleMaxPrice =
      params.scaleMaxPrice === undefined
        ? undefined
        : Number.parseFloat(params.scaleMaxPrice);
    const scaleWeightedPrice =
      scaleMinPrice !== undefined &&
      scaleMaxPrice !== undefined &&
      Number.isFinite(scaleMinPrice) &&
      Number.isFinite(scaleMaxPrice) &&
      scaleMinPrice > 0 &&
      scaleMaxPrice > 0
        ? ((): number => {
            const count = params.scaleNumOrders;
            const skew = params.scaleSkew;
            if (
              count === undefined ||
              !Number.isInteger(count) ||
              count < SCALE_ORDER_COUNT.min ||
              count > SCALE_ORDER_COUNT.max ||
              (skew !== undefined && (!Number.isFinite(skew) || skew <= 0))
            ) {
              return (scaleMinPrice + scaleMaxPrice) / 2;
            }

            let weightedPrice = 0;
            let weightSum = 0;
            for (let index = 0; index < count; index++) {
              const weight = 1 + (((skew ?? 1) - 1) * index) / (count - 1);
              const price =
                scaleMinPrice +
                ((scaleMaxPrice - scaleMinPrice) * index) / (count - 1);
              weightedPrice += price * weight;
              weightSum += weight;
            }
            return weightedPrice / weightSum;
          })()
        : undefined;

    const price = [
      limitPrice,
      triggerPrice,
      scaleWeightedPrice,
      params.priceAtCalculation,
      params.currentPrice,
    ]
      .filter(
        (candidate): candidate is number =>
          candidate !== undefined &&
          Number.isFinite(candidate) &&
          candidate > 0,
      )
      .at(0);

    return price === undefined ? undefined : size * price;
  }

  /**
   * Resolve the fee discount for a submission, measuring the call.
   *
   * Uses controller dependencies injected via `setControllerDependencies()`;
   * without them there is no resolver to ask and the caller pays the
   * undiscounted fee. Helper method for the placement orchestration paths.
   *
   * @param orderNotionalUsd - The order's notional in USD, when it can be
   * priced. This is what lets the subscription source resolve to a blended
   * rate: omitting it resolves every bounded allowance as a full waiver,
   * charging 0 bips on an order the preview quoted a blend for.
   * @param provider - The actual provider receiving this submission.
   * @param context - The submission context, including its network.
   * @param providerId - Explicit route, when the caller supplied one.
   * @param reservedSubscriptionNotionalUsd - Allowance already allocated to earlier venues in this batch.
   * @returns The resolved fee, or undefined when controller dependencies are
   * unavailable.
   */
  async #calculateFeeDiscountWithMeasurement(
    orderNotionalUsd: number | undefined,
    provider: PerpsProvider,
    context: ServiceContext,
    providerId?: PerpsProviderType,
    reservedSubscriptionNotionalUsd = 0,
  ): Promise<PerpsFeeResolution | undefined> {
    // Check if controller dependencies are available
    if (!this.#controllerDeps) {
      this.#deps.debugLogger.log(
        'TradingService: Controller dependencies not set, skipping fee discount',
      );
      return undefined;
    }

    const { rewardsIntegrationService } = this.#controllerDeps;

    const orderExecutionFeeDiscountStartTime = this.#deps.performance.now();

    // The notional is what lets the subscription source resolve to a blended
    // rate. Without it a bounded allowance cannot safely cover the batch.
    const scope = {
      providerId:
        provider.getWriteProviderId?.(providerId) ?? provider.protocolId,
      isTestnet: context.tracingContext.isTestnet,
    };
    const resolution = await rewardsIntegrationService.resolveFee(
      orderNotionalUsd,
      scope,
      reservedSubscriptionNotionalUsd,
    );

    const orderExecutionFeeDiscountDuration =
      this.#deps.performance.now() - orderExecutionFeeDiscountStartTime;

    // Record measurement
    this.#deps.tracer.setMeasurement(
      PerpsMeasurementName.PerpsRewardsOrderExecutionFeeDiscountApiCall,
      orderExecutionFeeDiscountDuration,
      'millisecond',
    );

    this.#deps.debugLogger.log(
      'TradingService: Fee discount API call completed',
      {
        discountBips: resolution.discountBips,
        source: resolution.source,
        orderNotionalUsd,
        subscriptionWaiverKind: resolution.subscriptionWaiverKind,
        duration: `${orderExecutionFeeDiscountDuration.toFixed(0)}ms`,
      },
    );

    return resolution;
  }

  /**
   * Edit an existing order with full orchestration
   * Handles tracing, fee discounts, state management, and analytics
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.params - The operation parameters.
   * @param options.context - The service context for dependencies.
   * @returns The result of the operation.
   */
  async editOrder(options: {
    provider: PerpsProvider;
    params: EditOrderParams;
    context: ServiceContext;
  }): Promise<OrderResult> {
    const { provider, params, context } = options;
    const traceId = uuidv4();
    const startTime = this.#deps.performance.now();
    // Starts from what the order names and is resolved inside the try block.
    let editMarginProperties = this.#buildMarginProperties(
      params.newOrder.trackingData,
      params.newOrder.marginMode,
    );
    let traceData:
      | { success: boolean; error?: string; orderId?: string }
      | undefined;

    try {
      this.#deps.tracer.trace({
        name: PerpsTraceNames.EditOrder,
        id: traceId,
        op: PerpsTraceOperations.OrderSubmission,
        tags: {
          provider: context.tracingContext.provider,
          orderType: params.newOrder.orderType,
          market: params.newOrder.symbol,
          leverage: String(params.newOrder.leverage ?? 1),
          isTestnet: String(context.tracingContext.isTestnet),
        },
        data: {
          isBuy: params.newOrder.isBuy,
          orderPrice: params.newOrder.price ?? '',
        },
      });

      // An edited order rests on the book, so a market with no position can
      // still be locked to a mode by that order. The lookup runs alongside the
      // edit, so it never delays the edit; the resolved type goes on the event.
      const marginTypePromise = this.#resolveMarginType({
        provider,
        context,
        symbol: params.newOrder.symbol,
        providerId: params.newOrder.providerId,
        explicit: params.newOrder.marginMode,
        trackingData: params.newOrder.trackingData,
        readLock: true,
      });

      // Execute order edit with fee discount management
      const result = await this.#withFeeDiscount({
        provider,
        resolveFee: () =>
          this.#calculateFeeDiscountWithMeasurement(
            this.#resolveOrderNotionalUsd(params.newOrder),
            provider,
            context,
            params.newOrder.providerId,
          ),
        operation: () => provider.editOrder(params),
      });
      editMarginProperties = this.#buildMarginProperties(
        params.newOrder.trackingData,
        await marginTypePromise,
      );

      const completionDuration = this.#deps.performance.now() - startTime;

      if (result.success) {
        // Update state on success
        if (context.stateManager) {
          context.stateManager.update((state) => {
            state.lastUpdateTimestamp = Date.now();
          });
        }

        // Track order edit executed
        const editExecutedProps: PerpsAnalyticsProperties = {
          [PERPS_EVENT_PROPERTY.STATUS]: PERPS_EVENT_VALUE.STATUS.EXECUTED,
          [PERPS_EVENT_PROPERTY.ASSET]: params.newOrder.symbol,
          [PERPS_EVENT_PROPERTY.DIRECTION]: params.newOrder.isBuy
            ? PERPS_EVENT_VALUE.DIRECTION.LONG
            : PERPS_EVENT_VALUE.DIRECTION.SHORT,
          ...this.#buildTradeIntentProperties(params.newOrder),
          [PERPS_EVENT_PROPERTY.LEVERAGE]: params.newOrder.leverage ?? 1,
          [PERPS_EVENT_PROPERTY.ORDER_SIZE]: params.newOrder.size,
          [PERPS_EVENT_PROPERTY.COMPLETION_DURATION]: completionDuration,
          ...editMarginProperties,
          ...environmentTypeProperty(
            params.newOrder.trackingData?.environmentType,
          ),
        };
        if (params.newOrder.price) {
          editExecutedProps[PERPS_EVENT_PROPERTY.LIMIT_PRICE] = parseFloat(
            params.newOrder.price,
          );
        }
        this.#deps.metrics.trackPerpsEvent(
          PerpsAnalyticsEvent.TradeTransaction,
          editExecutedProps,
        );

        traceData = { success: true, orderId: result.orderId ?? '' };
      } else {
        // Track order edit failed
        this.#deps.metrics.trackPerpsEvent(
          PerpsAnalyticsEvent.TradeTransaction,
          {
            [PERPS_EVENT_PROPERTY.STATUS]: PERPS_EVENT_VALUE.STATUS.FAILED,
            [PERPS_EVENT_PROPERTY.ASSET]: params.newOrder.symbol,
            [PERPS_EVENT_PROPERTY.DIRECTION]: params.newOrder.isBuy
              ? PERPS_EVENT_VALUE.DIRECTION.LONG
              : PERPS_EVENT_VALUE.DIRECTION.SHORT,
            ...this.#buildTradeIntentProperties(params.newOrder),
            [PERPS_EVENT_PROPERTY.LEVERAGE]: params.newOrder.leverage ?? 1,
            [PERPS_EVENT_PROPERTY.ORDER_SIZE]: params.newOrder.size,
            [PERPS_EVENT_PROPERTY.COMPLETION_DURATION]: completionDuration,
            [PERPS_EVENT_PROPERTY.ERROR_MESSAGE]: resolveFailureErrorMessage(
              'edit_order',
              { result },
            ),
            ...editMarginProperties,
            ...environmentTypeProperty(
              params.newOrder.trackingData?.environmentType,
            ),
          },
        );

        traceData = { success: false, error: result.error ?? 'Unknown error' };
      }

      return result;
    } catch (error) {
      const completionDuration = this.#deps.performance.now() - startTime;

      // Track order edit exception
      this.#deps.metrics.trackPerpsEvent(PerpsAnalyticsEvent.TradeTransaction, {
        [PERPS_EVENT_PROPERTY.STATUS]: PERPS_EVENT_VALUE.STATUS.FAILED,
        [PERPS_EVENT_PROPERTY.ASSET]: params.newOrder.symbol,
        [PERPS_EVENT_PROPERTY.DIRECTION]: params.newOrder.isBuy
          ? PERPS_EVENT_VALUE.DIRECTION.LONG
          : PERPS_EVENT_VALUE.DIRECTION.SHORT,
        ...this.#buildTradeIntentProperties(params.newOrder),
        [PERPS_EVENT_PROPERTY.LEVERAGE]: params.newOrder.leverage ?? 1,
        [PERPS_EVENT_PROPERTY.ORDER_SIZE]: params.newOrder.size,
        [PERPS_EVENT_PROPERTY.COMPLETION_DURATION]: completionDuration,
        [PERPS_EVENT_PROPERTY.ERROR_MESSAGE]: resolveFailureErrorMessage(
          'edit_order',
          { thrown: error },
        ),
        ...editMarginProperties,
        ...environmentTypeProperty(
          params.newOrder.trackingData?.environmentType,
        ),
      });

      this.#deps.logger.error(
        ensureError(error, 'TradingService.editOrder'),
        this.#getErrorContext(
          context,
          context.errorContext.method,
          {
            operation: PERPS_ERROR_OPERATION.OrderManagement,
            action: PERPS_ERROR_ACTION.EditOrder,
          },
          {
            orderId: params.orderId,
          },
        ),
      );

      traceData = {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
      throw error;
    } finally {
      this.#deps.tracer.endTrace({
        name: PerpsTraceNames.EditOrder,
        id: traceId,
        status: getTraceStatus(traceData?.success),
        data: traceData,
      });
    }
  }

  /**
   * Cancel a single order with full orchestration
   * Handles tracing, state management, and analytics
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.params - The operation parameters.
   * @param options.context - The service context for dependencies.
   * @param options.bulkActionId - Optional batch correlation id.
   * @returns The result of the operation.
   */
  async cancelOrder(options: {
    provider: PerpsProvider;
    params: CancelOrderParams;
    context: ServiceContext;
    bulkActionId?: string;
  }): Promise<CancelOrderResult> {
    const { provider, params, context, bulkActionId } = options;
    const traceId = uuidv4();
    const startTime = this.#deps.performance.now();
    let traceData:
      | { success: boolean; error?: string; orderId?: string }
      | undefined;

    // Shared attribution + bulk correlation props
    const cancelExtraProps: PerpsAnalyticsProperties = {
      ...this.#buildAttributionProperties(params.trackingData),
      ...(bulkActionId && {
        [PERPS_EVENT_PROPERTY.BULK_ACTION_ID]: bulkActionId,
      }),
    };

    try {
      // Start trace for the entire operation
      this.#deps.tracer.trace({
        name: PerpsTraceNames.CancelOrder,
        id: traceId,
        op: PerpsTraceOperations.OrderSubmission,
        tags: {
          provider: context.tracingContext.provider,
          market: params.symbol,
          isTestnet: String(context.tracingContext.isTestnet),
        },
        data: {
          orderId: params.orderId,
        },
      });

      // Start the margin lookup without awaiting it. The cancel must reach the
      // provider first: a reprice can swap the order ID while a lookup is
      // waiting, and the provider resolves the ID before its first await. The
      // lookup may see the lock already released, in which case the terminal
      // event omits margin_type.
      const marginTypePromise = this.#resolveMarginType({
        provider,
        context,
        symbol: params.symbol,
        providerId: params.providerId,
        trackingData: params.trackingData,
        readLock: true,
      });

      // Emit submitted event before the provider round-trip. It carries only
      // the margin type the caller supplied; the resolved one goes on the
      // terminal event.
      this.#trackSubmitted(PerpsAnalyticsEvent.OrderCancelTransaction, {
        [PERPS_EVENT_PROPERTY.ASSET]: params.symbol,
        ...cancelExtraProps,
      });

      // Execute order cancellation
      const result = await provider.cancelOrder(params);
      Object.assign(
        cancelExtraProps,
        this.#buildMarginProperties(
          params.trackingData,
          await marginTypePromise,
        ),
      );
      const completionDuration = this.#deps.performance.now() - startTime;

      if (result.success) {
        // Update state on success
        if (context.stateManager) {
          context.stateManager.update((state) => {
            state.lastUpdateTimestamp = Date.now();
          });
        }

        // Track order cancel executed
        this.#deps.metrics.trackPerpsEvent(
          PerpsAnalyticsEvent.OrderCancelTransaction,
          {
            [PERPS_EVENT_PROPERTY.STATUS]: PERPS_EVENT_VALUE.STATUS.EXECUTED,
            [PERPS_EVENT_PROPERTY.ASSET]: params.symbol,
            [PERPS_EVENT_PROPERTY.COMPLETION_DURATION]: completionDuration,
            ...cancelExtraProps,
          },
        );

        traceData = { success: true, orderId: params.orderId };
      } else {
        // Track order cancel failed
        this.#deps.metrics.trackPerpsEvent(
          PerpsAnalyticsEvent.OrderCancelTransaction,
          {
            [PERPS_EVENT_PROPERTY.STATUS]: PERPS_EVENT_VALUE.STATUS.FAILED,
            [PERPS_EVENT_PROPERTY.ASSET]: params.symbol,
            [PERPS_EVENT_PROPERTY.COMPLETION_DURATION]: completionDuration,
            [PERPS_EVENT_PROPERTY.ERROR_MESSAGE]: resolveFailureErrorMessage(
              'cancel_order',
              { result },
            ),
            ...cancelExtraProps,
          },
        );

        if (!isSignerUnavailable(result.error)) {
          this.#deps.logger.error(
            getProviderErrorCause(result) ??
              ensureError(result.error, 'TradingService.cancelOrder'),
            this.#getErrorContext(
              context,
              'cancelOrder',
              {
                operation: PERPS_ERROR_OPERATION.OrderManagement,
                action: PERPS_ERROR_ACTION.CancelOrder,
              },
              {
                symbol: params.symbol,
                orderId: params.orderId,
                providerError: result.error ?? 'Unknown error',
              },
            ),
          );
        }

        traceData = { success: false, error: result.error ?? 'Unknown error' };
      }

      return result;
    } catch (error) {
      const completionDuration = this.#deps.performance.now() - startTime;

      // Track order cancel exception
      this.#deps.metrics.trackPerpsEvent(
        PerpsAnalyticsEvent.OrderCancelTransaction,
        {
          [PERPS_EVENT_PROPERTY.STATUS]: PERPS_EVENT_VALUE.STATUS.FAILED,
          [PERPS_EVENT_PROPERTY.ASSET]: params.symbol,
          [PERPS_EVENT_PROPERTY.COMPLETION_DURATION]: completionDuration,
          [PERPS_EVENT_PROPERTY.ERROR_MESSAGE]: resolveFailureErrorMessage(
            'cancel_order',
            { thrown: error },
          ),
          ...cancelExtraProps,
        },
      );

      this.#deps.logger.error(
        ensureError(error, 'TradingService.cancelOrder'),
        this.#getErrorContext(
          context,
          'cancelOrder',
          {
            operation: PERPS_ERROR_OPERATION.OrderManagement,
            action: PERPS_ERROR_ACTION.CancelOrder,
          },
          { symbol: params.symbol },
        ),
      );

      traceData = {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
      throw error;
    } finally {
      this.#deps.tracer.endTrace({
        name: PerpsTraceNames.CancelOrder,
        id: traceId,
        status: getTraceStatus(traceData?.success),
        data: traceData,
      });
    }
  }

  /**
   * Cancel multiple orders with full orchestration
   * Handles tracing, stream pausing, filtering, batch operations, and analytics
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.params - The operation parameters.
   * @param options.batchRoute - Route checked by the controller. Direct service callers omit it to resolve against their provider.
   * @param options.context - The service context for dependencies.
   * @param options.assertCurrent - Verifies the issuing account and provider before writes.
   * @param options.withStreamPause - The with stream pause value.
   * @returns The result of the operation.
   */
  async cancelOrders(options: {
    batchRoute?: ResolvedBatchRoute;
    provider: PerpsProvider;
    params: CancelOrdersParams;
    context: ServiceContext;
    assertCurrent?: () => void;
    withStreamPause: <TResult>(
      operation: () => Promise<TResult>,
      channels: string[],
    ) => Promise<TResult>;
  }): Promise<CancelOrdersResult> {
    const { provider, context, withStreamPause } = options;
    const selection = resolveCancelSelection(options.params);
    const batchRoute =
      options.batchRoute ??
      resolveBatchRoute(provider, options.params, selection);
    if (batchRoute.kind === 'refused') {
      return batchRouteRefusal();
    }
    const routedProviderId =
      batchRoute.kind === 'routed' ? batchRoute.providerId : undefined;
    const params = { ...options.params, providerId: routedProviderId };

    const traceId = uuidv4();
    // Correlation id linking every per-item event to the batch summary
    const bulkActionId = uuidv4();
    const startTime = this.#deps.performance.now();
    let operationResult: CancelOrdersResult | null = null;
    let operationError: Error | null = null;
    // The raw thrown value, kept so the failed event can classify it.
    let operationThrown: { thrown: unknown } | undefined;
    // Analytics-only message of an item-by-item batch, read from the raw
    // per-item outcomes; the returned item errors keep their own copy.
    let fallbackFailureMessage: string | undefined;
    // Margin types by venue and market, started alongside the batch. Settled
    // in the finally block, so the batch is never held behind the lookup.
    let batchMarginTypesPromise: Promise<Map<string, MarginMode>> | undefined;

    try {
      // Start trace for batch operation
      this.#deps.tracer.trace({
        name: PerpsTraceNames.CancelOrder,
        id: traceId,
        op: PerpsTraceOperations.OrderSubmission,
        tags: {
          provider: context.tracingContext.provider,
          isBatch: 'true',
          isTestnet: String(context.tracingContext.isTestnet),
        },
        data: {
          cancelAll: params.cancelAll ? 'true' : 'false',
          symbolCount: params.symbols?.length ?? 0,
          orderIdCount: params.orders?.length ?? params.orderIds?.length ?? 0,
        },
      });

      const discoveryFailures: NonNullable<
        CancelOrdersResult['discoveryFailures']
      > = [];
      // Pause orders stream to prevent WebSocket updates during cancellation
      operationResult = await withStreamPause(async () => {
        if (selection.kind === 'none') {
          return {
            success: false,
            successCount: 0,
            failureCount: 0,
            results: [],
          };
        }
        // Get all open orders
        if (!context.getOpenOrders) {
          throw new Error('getOpenOrders callback not provided in context');
        }
        type CancelCandidate = Pick<
          Order,
          'symbol' | 'orderId' | 'providerId' | 'detailedOrderType'
        > & { orderType?: Order['orderType']; restingOrderId?: string | null };
        const failures = new Map<PerpsProviderType, string>();
        const recordDiscoveryError = (
          error: unknown,
        ): OrderDiscoveryError | undefined => {
          let partial: OrderDiscoveryError;
          if (error instanceof OrderDiscoveryError) {
            partial = error;
          } else if (isPerpsProviderType(provider.protocolId)) {
            partial = new OrderDiscoveryError({
              failures: [
                {
                  providerId: provider.protocolId,
                  error: ensureError(error).message,
                },
              ],
            });
          } else {
            // An unknown protocol cannot be relabeled as an execution venue.
            return undefined;
          }
          for (const { providerId, error: message } of partial.failures) {
            const previous = failures.get(providerId);
            failures.set(
              providerId,
              previous && previous !== message
                ? `${previous}; ${message}`
                : message,
            );
          }
          return partial;
        };
        const unavailable = {
          success: false,
          successCount: 0,
          failureCount: 1,
          error: PERPS_ERROR_CODES.BATCH_INCOMPLETE,
          results: [],
        };
        let orders: CancelCandidate[];
        try {
          orders = await context.getOpenOrders({ throwOnUnavailable: true });
        } catch (error) {
          const partial = recordDiscoveryError(error);
          if (!partial) {
            return unavailable;
          }
          orders = partial.orders;
        } finally {
          options.assertCurrent?.();
        }

        let chaseVenues: ReadonlySet<PerpsProviderType> | undefined;
        if (selection.kind === 'orders') {
          chaseVenues = new Set(
            selection.orders.map((target) => target.providerId),
          );
        } else if (routedProviderId !== undefined) {
          chaseVenues = new Set([routedProviderId]);
        }
        // Read handles after the book so a first rest between reads is still reachable.
        let chases: BatchCancelChase[];
        try {
          chases =
            (await provider.getChaseOrdersForBatchCancel?.(chaseVenues)) ?? [];
        } catch (error) {
          const partial = recordDiscoveryError(error);
          if (!partial) {
            return unavailable;
          }
          chases = partial.chases;
        } finally {
          options.assertCurrent?.();
        }
        const handles = chases.map<CancelCandidate>(
          ({ handle, symbol, restingOrderId, providerId }) => ({
            orderId: handle,
            symbol,
            restingOrderId,
            providerId,
          }),
        );
        orders = [...orders, ...handles].filter(
          (order) =>
            routedProviderId === undefined ||
            (order.providerId ?? provider.protocolId) === routedProviderId,
        );
        for (const [failedProviderId, error] of failures) {
          if (
            routedProviderId !== undefined &&
            failedProviderId !== routedProviderId
          ) {
            continue;
          }
          let requestedOrderIds: string[] | undefined;
          if (selection.kind === 'orders') {
            requestedOrderIds = selection.orders
              .filter((target) => target.providerId === failedProviderId)
              .map((target) => target.orderId);
          } else if (selection.kind === 'orderIds') {
            requestedOrderIds = selection.orderIds;
          }
          // Discovery can fail within a venue while still returning the
          // requested order from another DEX on that same venue.
          const orderIds = requestedOrderIds?.filter(
            (orderId) =>
              !orders.some(
                (order) =>
                  order.orderId === orderId &&
                  (order.providerId ?? provider.protocolId) ===
                    failedProviderId,
              ),
          );
          // A scoped request on another venue is unaffected by this failure.
          if (orderIds?.length === 0) {
            continue;
          }
          discoveryFailures.push({
            providerId: failedProviderId,
            error,
            ...(orderIds !== undefined && {
              orderIds: [...new Set(orderIds)],
            }),
          });
        }
        // Execute the same normalized selector used by both route guards.
        let ordersToCancel: CancelCandidate[];
        switch (selection.kind) {
          case 'all':
            ordersToCancel = orders.filter(
              (order) => !isTPSLOrder(order.detailedOrderType),
            );
            break;
          case 'orders':
            ordersToCancel = orders.filter((order) =>
              selection.orders.some(
                (target) =>
                  target.orderId === order.orderId &&
                  target.providerId ===
                    (order.providerId ?? provider.protocolId),
              ),
            );
            break;
          case 'orderIds':
            ordersToCancel = orders.filter((order) =>
              selection.orderIds.includes(order.orderId),
            );
            break;
          case 'symbols':
            ordersToCancel = orders.filter((order) =>
              selection.symbols.includes(order.symbol),
            );
            break;
          default:
            assertExhaustive(selection);
        }

        // If a selector matched both a Chase handle and its venue child, the
        // existing child route stops the loop. Report just that selected order.
        const selectedIds = new Set(
          ordersToCancel.map(
            (order) =>
              `${order.providerId ?? provider.protocolId}:${order.orderId}`,
          ),
        );
        ordersToCancel = ordersToCancel.filter(
          (order) =>
            !order.restingOrderId ||
            !selectedIds.has(
              `${order.providerId ?? provider.protocolId}:${order.restingOrderId}`,
            ),
        );

        if (ordersToCancel.length === 0) {
          return {
            success: false,
            successCount: 0,
            failureCount: 0,
            results: [],
          };
        }

        // Start the margin lookups without awaiting them, so the batch reaches
        // the provider first (see cancelOrder).
        batchMarginTypesPromise = this.#resolveBatchMarginTypes({
          provider,
          context,
          targets: ordersToCancel,
        });

        // Use batch cancel if provider supports it. Each target keeps the
        // venue identity of the order it came from, so a mixed-venue batch is
        // executed on the venue that actually holds each order.
        if (provider.cancelOrders) {
          return await provider.cancelOrders(
            ordersToCancel.map((order) => ({
              symbol: order.symbol,
              orderId: order.orderId,
              ...(order.orderType !== undefined &&
                isStrategyOrderType(order.orderType) && {
                  orderType: order.orderType,
                }),
              ...(order.providerId !== undefined && {
                providerId: order.providerId,
              }),
            })),
          );
        }

        // Fallback: Cancel orders in parallel (for providers without batch support)
        const results = await Promise.allSettled(
          ordersToCancel.map((order) =>
            this.cancelOrder({
              provider,
              params: {
                symbol: order.symbol,
                orderId: order.orderId,
                ...(order.orderType !== undefined &&
                  isStrategyOrderType(order.orderType) && {
                    orderType: order.orderType,
                  }),
                // Keep each order's venue identity in the fallback path too.
                ...(order.providerId !== undefined && {
                  providerId: order.providerId,
                }),
              },
              context,
              bulkActionId,
            }),
          ),
        );

        fallbackFailureMessage = resolveSettledBatchFailureErrorMessage(
          'cancel_orders_batch',
          results,
        );

        // Aggregate results
        const successCount = results.filter(
          (res) => res.status === 'fulfilled' && res.value.success,
        ).length;
        const failureCount = results.length - successCount;

        return {
          success: successCount > 0,
          successCount,
          failureCount,
          results: results.map((result, index) => {
            let error: string | undefined;
            if (result.status === 'rejected') {
              error =
                result.reason instanceof Error
                  ? result.reason.message
                  : 'Unknown error';
            } else if (result.status === 'fulfilled' && !result.value.success) {
              error = result.value.error;
            }

            return {
              orderId: ordersToCancel[index].orderId,
              symbol: ordersToCancel[index].symbol,
              ...(ordersToCancel[index].providerId !== undefined && {
                providerId: ordersToCancel[index].providerId,
              }),
              success: Boolean(
                result.status === 'fulfilled' && result.value.success,
              ),
              error,
            };
          }),
        };
      }, ['orders']); // Disconnect orders stream during operation

      if (discoveryFailures.length > 0) {
        operationResult = {
          ...operationResult,
          failureCount:
            operationResult.failureCount +
            discoveryFailures.reduce(
              (count, failure) => count + (failure.orderIds?.length ?? 1),
              0,
            ),
          discoveryFailures,
          error: PERPS_ERROR_CODES.BATCH_INCOMPLETE,
        };
      }

      // Signer failures are retryable, so only the other failures are reported.
      const reportedFailures = operationResult.results.filter(
        (result) => !result.success && !isSignerUnavailable(result.error),
      );
      if (provider.cancelOrders && reportedFailures.length > 0) {
        const failureSummary = reportedFailures
          .map(
            (result) =>
              `${result.symbol}/${result.orderId}: ${result.error ?? 'Unknown error'}`,
          )
          .join('; ');

        this.#deps.logger.error(
          new Error(
            `cancelOrders batch failure: ${operationResult.failureCount}/${operationResult.results.length} failed (${reportedFailures.length} reported) - ${failureSummary}`,
          ),
          this.#getErrorContext(
            context,
            'cancelOrders',
            {
              operation: PERPS_ERROR_OPERATION.OrderManagement,
              action: PERPS_ERROR_ACTION.CancelOrder,
            },
            {
              successCount: operationResult.successCount,
              failureCount: operationResult.failureCount,
              reportedFailureCount: reportedFailures.length,
              cancelAll: params.cancelAll,
            },
          ),
        );
      }

      return operationResult;
    } catch (error) {
      operationError =
        error instanceof Error ? error : new Error(String(error));
      operationThrown = { thrown: error };
      this.#deps.logger.error(
        ensureError(error, 'TradingService.cancelOrders'),
        this.#getErrorContext(context, 'cancelOrders', {
          operation: PERPS_ERROR_OPERATION.OrderManagement,
          action: PERPS_ERROR_ACTION.CancelOrder,
        }),
      );
      throw error;
    } finally {
      const completionDuration = this.#deps.performance.now() - startTime;
      const batchMarginTypes =
        batchMarginTypesPromise === undefined
          ? new Map<string, MarginMode>()
          : await batchMarginTypesPromise;

      // Track batch cancel event (success or failure)
      const batchCancelFailed = !(
        operationResult?.success && operationResult.successCount > 0
      );
      const batchCancelProps: PerpsAnalyticsProperties = {
        [PERPS_EVENT_PROPERTY.STATUS]: batchCancelFailed
          ? PERPS_EVENT_VALUE.STATUS.FAILED
          : PERPS_EVENT_VALUE.STATUS.EXECUTED,
        [PERPS_EVENT_PROPERTY.COMPLETION_DURATION]: completionDuration,
        [PERPS_EVENT_PROPERTY.BULK_ACTION_ID]: bulkActionId,
        [PERPS_EVENT_PROPERTY.NUMBER_ORDERS_CANCELED]:
          operationResult?.successCount ?? 0,
        // A batch has one margin type only when every order it acted on shares
        // it; a mixed batch is omitted rather than guessed. Per-order events on
        // the fallback path still carry each order's own type.
        ...this.#buildMarginProperties(
          undefined,
          this.#uniformMarginType(
            (operationResult?.results ?? []).map((item) =>
              batchMarginTypes.get(
                marginKey(item.providerId ?? provider.protocolId, item.symbol),
              ),
            ),
          ),
        ),
      };
      if (batchCancelFailed) {
        batchCancelProps[PERPS_EVENT_PROPERTY.ERROR_MESSAGE] =
          (operationThrown ? undefined : fallbackFailureMessage) ??
          resolveBatchFailureErrorMessage(
            'cancel_orders_batch',
            'no_orders',
            operationThrown ?? { result: operationResult },
          );
      }
      this.#deps.metrics.trackPerpsEvent(
        PerpsAnalyticsEvent.OrderCancelTransaction,
        batchCancelProps,
      );

      this.#deps.tracer.endTrace({
        name: PerpsTraceNames.CancelOrder,
        id: traceId,
        status: getTraceStatus(operationResult?.success),
        data: {
          success: operationResult?.success === true,
          ...(operationError ? { error: operationError.message } : {}),
        },
      });
    }
  }

  /**
   * Close a single position with full orchestration
   * Handles tracing, fee discounts, state management, analytics, and data lake reporting
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.params - The operation parameters.
   * @param options.context - The service context for dependencies.
   * @param options.reportOrderToDataLake - The report order to data lake value.
   * @param options.bulkActionId - Optional batch correlation id.
   * @returns The result of the operation.
   */
  async closePosition(options: {
    provider: PerpsProvider;
    params: ClosePositionParams;
    context: ServiceContext;
    reportOrderToDataLake: ReportOrderToDataLake;
    bulkActionId?: string;
  }): Promise<OrderResult> {
    const { provider, params, context, reportOrderToDataLake, bulkActionId } =
      options;
    const traceId = uuidv4();
    const startTime = this.#deps.performance.now();
    let position: Position | undefined;
    let result: OrderResult | undefined;
    let traceData:
      | { success: boolean; error?: string; filledSize?: string }
      | undefined;

    try {
      this.#deps.tracer.trace({
        name: PerpsTraceNames.ClosePosition,
        id: traceId,
        op: PerpsTraceOperations.PositionManagement,
        tags: {
          provider: context.tracingContext.provider,
          symbol: params.symbol,
          closeSize: params.size ?? 'full',
          isTestnet: String(context.tracingContext.isTestnet),
        },
      });

      // Load position data with measurement
      position = await this.#loadPositionData({
        symbol: params.symbol,
        context,
        provider,
        providerId: params.providerId,
      });

      // Emit submitted event before the provider round-trip
      this.#trackSubmitted(PerpsAnalyticsEvent.PositionCloseTransaction, {
        [PERPS_EVENT_PROPERTY.ASSET]: params.symbol,
        [PERPS_EVENT_PROPERTY.ORDER_TYPE]:
          params.orderType ?? PERPS_EVENT_VALUE.ORDER_TYPE.MARKET,
        ...this.#buildSlippageProperties(params.trackingData),
        ...this.#buildAttributionProperties(
          params.trackingData,
          position?.leverage?.type,
        ),
        ...(bulkActionId && {
          [PERPS_EVENT_PROPERTY.BULK_ACTION_ID]: bulkActionId,
        }),
      });

      // Calculate fee discount with measurement. A full close commonly carries
      // only a symbol, so `params` alone prices it as undefined and the resolver
      // would quote a full waiver on an order the preview blended. The position
      // loaded above is the authoritative notional for exactly that case.
      const closeNotionalUsd =
        this.#resolveOrderNotionalUsd({
          ...params,
          // A partial close names a size but often no price; the position's own
          // value per unit prices it. A full close names neither, and falls back
          // to the whole position value below.
          currentPrice:
            params.currentPrice ?? this.#resolvePositionUnitPrice(position),
        }) ??
        this.#resolveOrderNotionalUsd({
          usdAmount: position?.positionValue,
        });

      // Execute position close with fee discount management
      result = await this.#withFeeDiscount({
        provider,
        resolveFee: () =>
          this.#calculateFeeDiscountWithMeasurement(
            closeNotionalUsd,
            provider,
            context,
            params.providerId,
          ),
        operation: () => provider.closePosition(params),
      });

      const completionDuration = this.#deps.performance.now() - startTime;

      if (result.success) {
        // Update state on success
        if (context.stateManager) {
          context.stateManager.update((state) => {
            state.lastUpdateTimestamp = Date.now();
          });
        }

        // Report to data lake (fire-and-forget)
        const executedVenue =
          result.providerId ?? params.providerId ?? provider.protocolId;
        this.#handleDataLakeReporting(
          reportOrderToDataLake,
          params.symbol,
          context,
          isPerpsProviderType(executedVenue) ? executedVenue : undefined,
        );

        traceData = { success: true, filledSize: result.filledSize ?? '' };

        // Invalidate standalone caches so external hooks (e.g., usePerpsPositionForAsset) refresh
        this.#deps.cacheInvalidator.invalidate({ cacheType: 'positions' });
        this.#deps.cacheInvalidator.invalidate({ cacheType: 'accountState' });
      } else {
        traceData = { success: false, error: result.error ?? 'Unknown error' };

        if (!isSignerUnavailable(result.error)) {
          this.#deps.logger.error(
            getProviderErrorCause(result) ??
              ensureError(result.error, 'TradingService.closePosition'),
            this.#getErrorContext(
              context,
              'closePosition',
              {
                operation: PERPS_ERROR_OPERATION.PositionManagement,
                action: PERPS_ERROR_ACTION.ClosePosition,
              },
              {
                symbol: params.symbol,
                providerError: result.error ?? 'Unknown error',
              },
            ),
          );
        }
      }

      // Track analytics (success or failure, includes partial fills)
      this.#trackPositionCloseResult({
        position,
        result,
        params,
        context,
        duration: completionDuration,
        bulkActionId,
      });

      return result;
    } catch (error) {
      const completionDuration = this.#deps.performance.now() - startTime;

      traceData = {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };

      // Track analytics for exception
      this.#trackPositionCloseResult({
        position,
        result: null,
        error: error instanceof Error ? error : undefined,
        params,
        context,
        duration: completionDuration,
        bulkActionId,
        errorMessage: resolveFailureErrorMessage('close_position', {
          thrown: error,
        }),
      });

      this.#deps.logger.error(
        ensureError(error, 'TradingService.closePosition'),
        this.#getErrorContext(
          context,
          context.errorContext.method,
          {
            operation: PERPS_ERROR_OPERATION.PositionManagement,
            action: PERPS_ERROR_ACTION.ClosePosition,
          },
          {
            symbol: params.symbol,
          },
        ),
      );

      throw error;
    } finally {
      // Always end trace on exit (success or failure)
      this.#deps.tracer.endTrace({
        name: PerpsTraceNames.ClosePosition,
        id: traceId,
        status: getTraceStatus(traceData?.success),
        data: traceData,
      });
    }
  }

  /**
   * Close multiple positions with full orchestration
   * Handles tracing, fee discounts, batch operations, and analytics
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.params - The operation parameters.
   * @param options.batchRoute - Route checked by the controller. Direct service callers omit it to resolve against their provider.
   * @param options.context - The service context for dependencies.
   * @returns The result of the operation.
   */
  async closePositions(options: {
    batchRoute?: ResolvedBatchRoute;
    provider: PerpsProvider;
    params: ClosePositionsParams;
    context: ServiceContext;
  }): Promise<ClosePositionsResult> {
    const { provider, context } = options;
    const selection = resolveCloseSelection(options.params);
    const batchRoute =
      options.batchRoute ??
      resolveBatchRoute(provider, options.params, selection);
    if (batchRoute.kind === 'refused') {
      return batchRouteRefusal();
    }
    const route =
      batchRoute.kind === 'routed' ? batchRoute.providerId : undefined;
    const params =
      route === undefined
        ? options.params
        : { ...options.params, providerId: route };
    const traceId = uuidv4();
    // Correlation id linking every per-item event to the batch summary
    const bulkActionId = uuidv4();
    const startTime = this.#deps.performance.now();
    let operationResult: ClosePositionsResult | null = null;
    let operationError: Error | null = null;
    // The raw thrown value, kept so the failed event can classify it.
    let operationThrown: { thrown: unknown } | undefined;
    // Analytics-only message of an item-by-item batch, read from the raw
    // per-item outcomes; the returned item errors keep their own copy.
    let fallbackFailureMessage: string | undefined;
    // Margin type by market symbol, recorded before the batch runs.
    const batchMarginTypes = new Map<string, MarginMode>();

    try {
      // Start trace for batch operation
      this.#deps.tracer.trace({
        name: PerpsTraceNames.ClosePosition,
        id: traceId,
        op: PerpsTraceOperations.PositionManagement,
        tags: {
          provider: context.tracingContext.provider,
          isBatch: 'true',
          isTestnet: String(context.tracingContext.isTestnet),
        },
        data: {
          closeAll: params.closeAll ? 'true' : 'false',
          symbolCount: params.symbols?.length ?? 0,
        },
      });

      this.#deps.debugLogger.log('[closePositions] Batch method check', {
        providerType: provider.protocolId,
        providerKeys: Object.keys(provider).filter((key) =>
          key.includes('close'),
        ),
      });

      // An explicit empty target list closes nothing, on every path.
      if (selection.kind === 'none') {
        operationResult = {
          success: false,
          successCount: 0,
          failureCount: 0,
          results: [],
        };
        return operationResult;
      }

      // Record each position's margin type before closing, since a closed
      // position no longer reports one. A market whose position types
      // disagree across venues is dropped as unknown rather than guessed.
      const conflictingSymbols = new Set<string>();
      for (const position of await this.#loadPositions(context)) {
        const marginType = position.leverage?.type;
        const known = batchMarginTypes.get(position.symbol);
        if (marginType === undefined) {
          continue;
        }
        if (known !== undefined && known !== marginType) {
          conflictingSymbols.add(position.symbol);
        } else {
          batchMarginTypes.set(position.symbol, marginType);
        }
      }
      for (const symbol of conflictingSymbols) {
        batchMarginTypes.delete(symbol);
      }

      // Use batch close if provider supports it (provider handles filtering)
      if (provider.closePositions) {
        // Each venue submits its batch under one builder context, so its fee
        // is priced against the sum of the positions it will close — and only
        // those: a fan-out reaches several venues, each with its own fee.
        const feeRoutes = await this.#resolveBatchCloseFeeRoutes({
          providerId: params.providerId,
          selection,
          provider,
        });

        operationResult = await this.#withFeeResolutions({
          provider,
          resolveFees: async () => {
            const resolutions: {
              providerId?: PerpsProviderType;
              resolution: PerpsFeeResolution | undefined;
            }[] = [];
            let reservedSubscriptionNotionalUsd = 0;
            for (const { providerId, notionalUsd } of feeRoutes) {
              const supportsFees =
                provider.supportsFeeResolution?.(providerId) ??
                hasFeeSetter(provider);
              if (!supportsFees) {
                continue;
              }
              const resolution =
                await this.#calculateFeeDiscountWithMeasurement(
                  notionalUsd,
                  provider,
                  context,
                  providerId,
                  reservedSubscriptionNotionalUsd,
                );
              reservedSubscriptionNotionalUsd +=
                resolution?.subscriptionCoveredNotionalUsd ?? 0;
              resolutions.push({ providerId, resolution });
            }
            return resolutions;
          },
          operation: async () => {
            if (!provider.closePositions) {
              throw new Error('closePositions method not available');
            }
            return provider.closePositions(params);
          },
        });
      } else {
        // Fallback: Get positions, filter, and close in parallel
        let positions: Pick<
          ClosePositionParams,
          'symbol' | 'providerId' | 'expectedAccountId'
        >[];
        if (provider.getClosePositionTargets) {
          positions = await provider.getClosePositionTargets();
        } else {
          if (!context.getPositions) {
            throw new Error('getPositions callback not provided in context');
          }
          positions = await context.getPositions({
            throwOnUnavailable: true,
          });
        }

        // Tagged targets name the positions to close. A provider without a
        // batch method must not treat a target list as close-all just because
        // `symbols` was omitted.
        if (route !== undefined) {
          positions = positions.filter(
            (position) =>
              (position.providerId ?? provider.protocolId) === route,
          );
        }
        let positionsToClose: typeof positions;
        switch (selection.kind) {
          case 'targets':
            positionsToClose = positions.filter((position) =>
              selection.targets.some((target) => {
                if (target.symbol !== position.symbol) {
                  return false;
                }
                if (position.providerId !== undefined) {
                  return target.providerId === position.providerId;
                }
                // Direct-provider positions are unlabeled. They belong to this
                // provider, so a target for a different venue does not match.
                return target.providerId === provider.protocolId;
              }),
            );
            break;
          case 'all':
            positionsToClose = positions;
            break;
          case 'symbols':
            positionsToClose = positions.filter((pos) =>
              selection.symbols.includes(pos.symbol),
            );
            break;
          default:
            assertExhaustive(selection);
        }

        if (positionsToClose.length === 0) {
          operationResult = {
            success: false,
            successCount: 0,
            failureCount: 0,
            results: [],
          };
          return operationResult;
        }

        const results = await Promise.allSettled(
          positionsToClose.map((position) =>
            this.closePosition({
              provider,
              params: {
                symbol: position.symbol,
                ...(position.expectedAccountId !== undefined && {
                  expectedAccountId: position.expectedAccountId,
                }),
              },
              context,
              reportOrderToDataLake: () => Promise.resolve({ success: true }), // No-op for batch fallback
              bulkActionId,
            }),
          ),
        );

        // Aggregate results
        fallbackFailureMessage = resolveSettledBatchFailureErrorMessage(
          'close_positions_batch',
          results,
        );
        const successCount = results.filter(
          (res) => res.status === 'fulfilled' && res.value.success,
        ).length;
        const failureCount = results.length - successCount;

        operationResult = {
          success: successCount > 0,
          successCount,
          failureCount,
          results: results.map((result, index) => {
            let error: string | undefined;
            if (result.status === 'rejected') {
              error =
                result.reason instanceof Error
                  ? result.reason.message
                  : 'Unknown error';
            } else if (result.status === 'fulfilled' && !result.value.success) {
              error = result.value.error;
            }

            return {
              symbol: positionsToClose[index].symbol,
              success: Boolean(
                result.status === 'fulfilled' && result.value.success,
              ),
              error,
            };
          }),
        };
      }

      // Signer failures are retryable, so only the other failures are reported.
      const reportedFailures = operationResult.results.filter(
        (result) => !result.success && !isSignerUnavailable(result.error),
      );
      if (provider.closePositions && reportedFailures.length > 0) {
        const failureSummary = reportedFailures
          .map(
            (result) => `${result.symbol}: ${result.error ?? 'Unknown error'}`,
          )
          .join('; ');
        const batchError = new Error(
          `closePositions batch failure: ${operationResult.failureCount}/${operationResult.results.length} failed (${reportedFailures.length} reported) - ${failureSummary}`,
        );
        const reportedCauses = reportedFailures.flatMap((result) => {
          const cause = getProviderErrorCause(result);
          return cause ? [cause] : [];
        });
        if (reportedCauses.length === 1) {
          batchError.cause = reportedCauses[0];
        } else if (reportedCauses.length > 1) {
          batchError.cause = new AggregateError(
            reportedCauses,
            'closePositions per-position failures',
          );
        }

        this.#deps.logger.error(
          batchError,
          this.#getErrorContext(
            context,
            'closePositions',
            {
              operation: PERPS_ERROR_OPERATION.PositionManagement,
              action: PERPS_ERROR_ACTION.ClosePosition,
            },
            {
              successCount: operationResult.successCount,
              failureCount: operationResult.failureCount,
              reportedFailureCount: reportedFailures.length,
              symbols: params.symbols?.length ?? 0,
              closeAll: params.closeAll,
            },
          ),
        );
      }

      return operationResult;
    } catch (error) {
      operationError =
        error instanceof Error ? error : new Error(String(error));
      operationThrown = { thrown: error };
      this.#deps.logger.error(
        ensureError(error, 'TradingService.closePositions'),
        this.#getErrorContext(
          context,
          'closePositions',
          {
            operation: PERPS_ERROR_OPERATION.PositionManagement,
            action: PERPS_ERROR_ACTION.ClosePosition,
          },
          {
            symbols: params.symbols?.length ?? 0,
            closeAll: params.closeAll,
          },
        ),
      );
      throw error;
    } finally {
      const completionDuration = this.#deps.performance.now() - startTime;

      // Track batch close event (success or failure). A batch close always
      // submits market orders, on both the provider and fallback paths.
      const batchCloseFailed = !(
        operationResult?.success && operationResult.successCount > 0
      );
      const batchCloseProps: PerpsAnalyticsProperties = {
        [PERPS_EVENT_PROPERTY.STATUS]: batchCloseFailed
          ? PERPS_EVENT_VALUE.STATUS.FAILED
          : PERPS_EVENT_VALUE.STATUS.EXECUTED,
        [PERPS_EVENT_PROPERTY.ORDER_TYPE]: PERPS_EVENT_VALUE.ORDER_TYPE.MARKET,
        [PERPS_EVENT_PROPERTY.COMPLETION_DURATION]: completionDuration,
        [PERPS_EVENT_PROPERTY.BULK_ACTION_ID]: bulkActionId,
        [PERPS_EVENT_PROPERTY.NUMBER_POSITIONS_CLOSED]:
          operationResult?.successCount ?? 0,
        // A batch has one margin type only when every position it acted on
        // shares it; a mixed batch is omitted rather than guessed. Per-position
        // events on the fallback path still carry each position's own type.
        ...this.#buildMarginProperties(
          undefined,
          this.#uniformMarginType(
            (operationResult?.results ?? []).map((item) =>
              batchMarginTypes.get(item.symbol),
            ),
          ),
        ),
      };
      if (batchCloseFailed) {
        batchCloseProps[PERPS_EVENT_PROPERTY.ERROR_MESSAGE] =
          (operationThrown ? undefined : fallbackFailureMessage) ??
          resolveBatchFailureErrorMessage(
            'close_positions_batch',
            'no_positions',
            operationThrown ?? { result: operationResult },
          );
      }
      this.#deps.metrics.trackPerpsEvent(
        PerpsAnalyticsEvent.PositionCloseTransaction,
        batchCloseProps,
      );

      // Invalidate standalone caches on successful batch close
      if (operationResult?.success && operationResult.successCount > 0) {
        this.#deps.cacheInvalidator.invalidate({ cacheType: 'positions' });
        this.#deps.cacheInvalidator.invalidate({ cacheType: 'accountState' });
      }

      this.#deps.tracer.endTrace({
        name: PerpsTraceNames.ClosePosition,
        id: traceId,
        status: getTraceStatus(operationResult?.success),
        data: {
          success: operationResult?.success === true,
          ...(operationError ? { error: operationError.message } : {}),
        },
      });
    }
  }

  /**
   * Update TP/SL for an existing position with full orchestration
   * Handles tracing, fee discounts, state management, and analytics
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.params - The operation parameters.
   * @param options.context - The service context for dependencies.
   * @returns The result of the operation.
   */
  async updatePositionTPSL(options: {
    provider: PerpsProvider;
    params: UpdatePositionTPSLParams;
    context: ServiceContext;
  }): Promise<OrderResult> {
    const { provider, params } = options;
    return this.#writePositionTpsl({
      ...options,
      operationName: 'updatePositionTPSL',
      operation: () => provider.updatePositionTPSL(params),
    });
  }

  /**
   * Replace one TP/SL leg of an existing position, leaving the other leg as
   * it is. Tracing, fee discounts, state and analytics match
   * {@link updatePositionTPSL}, reported for the replaced leg only.
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.params - The leg replacement parameters.
   * @param options.context - The service context for dependencies.
   * @returns The result of the operation.
   */
  async replacePositionTPSLLeg(options: {
    provider: PerpsProvider;
    params: ReplacePositionTPSLLegParams;
    context: ServiceContext;
  }): Promise<OrderResult> {
    const { provider, params, context } = options;
    const { symbol, leg, triggerPrice, limitPrice, trackingData, providerId } =
      params;
    return this.#writePositionTpsl({
      provider,
      context,
      params: {
        symbol,
        ...toPositionTpslLegPrices({ leg, triggerPrice }),
        ...(trackingData && { trackingData }),
        ...(providerId && { providerId }),
      },
      limitPrice,
      operationName: 'replacePositionTPSLLeg',
      operation: async () => {
        if (!provider.replacePositionTPSLLeg) {
          throw createTpslLegReplaceUnsupportedError();
        }
        return provider.replacePositionTPSLLeg(params);
      },
    });
  }

  /**
   * Shared orchestration for position TP/SL writes.
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.params - The TP/SL being written, used for fees, tracing and analytics.
   * @param options.context - The service context for dependencies.
   * @param options.limitPrice - Fill price of a single replaced leg. The fee
   * notional uses it instead of the trigger, as the venue fills at it.
   * @param options.operationName - Method name reported in error context.
   * @param options.operation - The provider write to run.
   * @returns The result of the operation.
   */
  async #writePositionTpsl(options: {
    provider: PerpsProvider;
    params: UpdatePositionTPSLParams;
    context: ServiceContext;
    limitPrice?: string;
    operationName: 'updatePositionTPSL' | 'replacePositionTPSLLeg';
    operation: () => Promise<OrderResult>;
  }): Promise<OrderResult> {
    const { provider, params, context, limitPrice, operationName, operation } =
      options;
    const traceId = uuidv4();
    const startTime = this.#deps.performance.now();
    let traceData: { success: boolean; error?: string } | undefined;
    let result: OrderResult | undefined;
    let errorMessage: string | undefined;

    // Extract tracking data with defaults
    const direction = params.trackingData?.direction;
    const positionSize = params.trackingData?.positionSize;
    const source =
      params.trackingData?.source ?? PERPS_EVENT_VALUE.SOURCE.TP_SL_VIEW;
    const takeProfitPercentage = params.trackingData?.takeProfitPercentage;
    const stopLossPercentage = params.trackingData?.stopLossPercentage;
    const isEditingExistingPosition =
      params.trackingData?.isEditingExistingPosition ?? false;
    // Margin type of the position, resolved inside the try block and reused by
    // the terminal event below.
    let marginType: MarginMode | undefined = params.position?.leverage?.type;

    try {
      this.#deps.tracer.trace({
        name: PerpsTraceNames.UpdateTpsl,
        id: traceId,
        op: PerpsTraceOperations.PositionManagement,
        tags: {
          provider: context.tracingContext.provider,
          market: params.symbol,
          isTestnet: String(context.tracingContext.isTestnet),
        },
        data: {
          takeProfitPrice: params.takeProfitPrice ?? '',
          stopLossPrice: params.stopLossPrice ?? '',
        },
      });

      // The position is read once and shared by the margin type below and the
      // fee pricing further down.
      let positionPromise: Promise<Position | undefined> | undefined;
      const getPosition = (): Promise<Position | undefined> =>
        (positionPromise ??= params.position
          ? Promise.resolve(params.position)
          : this.#loadPositionData({
              symbol: params.symbol,
              context,
              provider,
              providerId: params.providerId,
            }));

      marginType = await this.#resolveMarginType({
        provider,
        context,
        symbol: params.symbol,
        providerId: params.providerId,
        position: await getPosition(),
        loadPosition: false,
        trackingData: params.trackingData,
      });

      // Emit submitted event before the provider round-trip
      this.#trackSubmitted(PerpsAnalyticsEvent.RiskManagement, {
        [PERPS_EVENT_PROPERTY.ASSET]: params.symbol,
        [PERPS_EVENT_PROPERTY.SOURCE]: source,
        ...this.#buildAttributionProperties(params.trackingData, marginType),
      });

      // The batch shares one builder fee. Price each included trigger at its
      // own level and size, then use the largest notional. An omitted size
      // covers the absolute position size, including for short positions.
      const triggerNotionalsUsd = await Promise.all(
        [
          { price: params.takeProfitPrice, size: params.takeProfitSize },
          { price: params.stopLossPrice, size: params.stopLossSize },
        ]
          .filter(
            (trigger): trigger is { price: string; size: string | undefined } =>
              trigger.price !== undefined,
          )
          .map(async ({ price, size }) => {
            const triggerSize = size ?? (await getPosition())?.size;
            return this.#resolveOrderNotionalUsd({
              size:
                triggerSize === undefined
                  ? undefined
                  : Math.abs(Number.parseFloat(triggerSize)).toString(),
              price: limitPrice,
              triggerPrice: price,
            });
          }),
      );

      // A known sibling cannot stand in for a trigger whose size is unknown.
      // Passing undefined withholds a bounded waiver for the entire batch.
      const pricedTriggerNotionalsUsd = triggerNotionalsUsd.filter(
        (notional): notional is number =>
          notional !== undefined && Number.isFinite(notional) && notional > 0,
      );
      const tpslNotionalUsd =
        pricedTriggerNotionalsUsd.length > 0 &&
        pricedTriggerNotionalsUsd.length === triggerNotionalsUsd.length
          ? Math.max(...pricedTriggerNotionalsUsd)
          : undefined;
      // Execute with fee discount management
      result = await this.#withFeeDiscount({
        provider,
        resolveFee: () =>
          this.#calculateFeeDiscountWithMeasurement(
            tpslNotionalUsd,
            provider,
            context,
            params.providerId,
          ),
        operation,
      });

      if (result.success) {
        // Update state on success
        if (context.stateManager) {
          context.stateManager.update((state) => {
            state.lastUpdateTimestamp = Date.now();
          });
        }
        traceData = { success: true };
      } else {
        errorMessage = resolveFailureErrorMessage('update_tpsl', { result });
        traceData = { success: false, error: result.error ?? 'Unknown error' };
      }

      return result;
    } catch (error) {
      errorMessage = resolveFailureErrorMessage('update_tpsl', {
        thrown: error,
      });
      traceData = {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };

      this.#deps.logger.error(
        ensureError(error, `TradingService.${operationName}`),
        this.#getErrorContext(
          context,
          operationName,
          {
            operation: PERPS_ERROR_OPERATION.PositionManagement,
            action: PERPS_ERROR_ACTION.PositionTpslUpdate,
          },
          {
            symbol: params.symbol,
            hasTakeProfit: Boolean(params.takeProfitPrice),
            hasStopLoss: Boolean(params.stopLossPrice),
          },
        ),
      );

      throw error;
    } finally {
      const completionDuration = this.#deps.performance.now() - startTime;

      // Determine screen type based on whether editing existing position
      const screenType = isEditingExistingPosition
        ? PERPS_EVENT_VALUE.SCREEN_TYPE.EDIT_TPSL
        : PERPS_EVENT_VALUE.SCREEN_TYPE.CREATE_TPSL;

      // Determine if TP/SL are set
      const hasTakeProfit = Boolean(params.takeProfitPrice);
      const hasStopLoss = Boolean(params.stopLossPrice);

      // Determine TP/SL action type
      let tpslAction: string | undefined;
      if (hasTakeProfit && hasStopLoss) {
        tpslAction = PERPS_EVENT_VALUE.ACTION.TPSL;
      } else if (hasTakeProfit) {
        tpslAction = PERPS_EVENT_VALUE.ACTION.TP;
      } else if (hasStopLoss) {
        tpslAction = PERPS_EVENT_VALUE.ACTION.SL;
      }

      // Build comprehensive event properties
      const eventProperties = {
        [PERPS_EVENT_PROPERTY.STATUS]: result?.success
          ? PERPS_EVENT_VALUE.STATUS.EXECUTED
          : PERPS_EVENT_VALUE.STATUS.FAILED,
        [PERPS_EVENT_PROPERTY.ASSET]: params.symbol,
        [PERPS_EVENT_PROPERTY.COMPLETION_DURATION]: completionDuration,
        [PERPS_EVENT_PROPERTY.SOURCE]: source,
        [PERPS_EVENT_PROPERTY.SCREEN_TYPE]: screenType,
        [PERPS_EVENT_PROPERTY.HAS_TAKE_PROFIT]: hasTakeProfit,
        [PERPS_EVENT_PROPERTY.HAS_STOP_LOSS]: hasStopLoss,
        ...(tpslAction && {
          [PERPS_EVENT_PROPERTY.ACTION]: tpslAction,
        }),
        ...(direction && {
          [PERPS_EVENT_PROPERTY.DIRECTION]:
            direction === 'long'
              ? PERPS_EVENT_VALUE.DIRECTION.LONG
              : PERPS_EVENT_VALUE.DIRECTION.SHORT,
        }),
        ...(positionSize !== undefined && {
          [PERPS_EVENT_PROPERTY.POSITION_SIZE]: positionSize,
        }),
        ...(params.takeProfitPrice && {
          [PERPS_EVENT_PROPERTY.TAKE_PROFIT_PRICE]: parseFloat(
            params.takeProfitPrice,
          ),
        }),
        ...(params.stopLossPrice && {
          [PERPS_EVENT_PROPERTY.STOP_LOSS_PRICE]: parseFloat(
            params.stopLossPrice,
          ),
        }),
        ...(takeProfitPercentage !== undefined && {
          [PERPS_EVENT_PROPERTY.TAKE_PROFIT_PERCENTAGE]: takeProfitPercentage,
        }),
        ...(stopLossPercentage !== undefined && {
          [PERPS_EVENT_PROPERTY.STOP_LOSS_PERCENTAGE]: stopLossPercentage,
        }),
        ...(!result?.success && {
          [PERPS_EVENT_PROPERTY.ERROR_MESSAGE]:
            errorMessage ??
            resolveFailureErrorMessage('update_tpsl', { result }),
        }),
        // Discovery attribution + margin type
        ...this.#buildAttributionProperties(params.trackingData, marginType),
      };

      // Track event once with all properties
      this.#deps.metrics.trackPerpsEvent(
        PerpsAnalyticsEvent.RiskManagement,
        eventProperties,
      );

      this.#deps.tracer.endTrace({
        name: PerpsTraceNames.UpdateTpsl,
        id: traceId,
        status: getTraceStatus(traceData?.success),
        data: traceData,
      });
    }
  }

  /**
   * Update margin for an existing position (add or remove)
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.symbol - The trading pair symbol.
   * @param options.amount - The amount value.
   * @param options.context - The service context for dependencies.
   * @returns The result of the operation.
   */
  async updateMargin(options: {
    provider: PerpsProvider;
    symbol: string;
    amount: string;
    /** Explicit venue route, forwarded so aggregated routing reaches it. */
    providerId?: PerpsProviderType;
    context: ServiceContext;
  }): Promise<{ success: boolean; error?: string }> {
    const { provider, symbol, amount, providerId, context } = options;
    const traceId = uuidv4();
    const startTime = this.#deps.performance.now();
    // Shared by the executed and failed Risk Management events below. Margin
    // can only be added to or removed from an isolated position, so the margin
    // type is always isolated here.
    const marginProperties = {
      [PERPS_EVENT_PROPERTY.ASSET]: symbol,
      [PERPS_EVENT_PROPERTY.MARGIN_TYPE]:
        PERPS_EVENT_VALUE.MARGIN_TYPE.ISOLATED,
      [PERPS_EVENT_PROPERTY.ACTION]:
        parseFloat(amount) > 0
          ? PERPS_EVENT_VALUE.ACTION.ADD_MARGIN
          : PERPS_EVENT_VALUE.ACTION.REMOVE_MARGIN,
      [PERPS_EVENT_PROPERTY.MARGIN_USED]: Math.abs(parseFloat(amount)),
    };

    try {
      this.#deps.tracer.trace({
        name: PerpsTraceNames.UpdateMargin,
        id: traceId,
        op: PerpsTraceOperations.PositionManagement,
        tags: {
          provider: context.tracingContext.provider,
          symbol,
          isAdd: String(parseFloat(amount) > 0),
          isTestnet: String(context.tracingContext.isTestnet),
        },
      });

      // Call provider method
      const result = await provider.updateMargin?.({
        symbol,
        amount,
        providerId,
      });

      if (!result) {
        throw new Error('Provider does not support margin adjustment');
      }

      const completionDuration = this.#deps.performance.now() - startTime;

      if (result.success) {
        // Update state on success
        if (context.stateManager) {
          context.stateManager.update((state) => {
            state.lastUpdateTimestamp = Date.now();
          });
        }

        // Track success analytics
        this.#deps.metrics.trackPerpsEvent(PerpsAnalyticsEvent.RiskManagement, {
          [PERPS_EVENT_PROPERTY.STATUS]: PERPS_EVENT_VALUE.STATUS.EXECUTED,
          ...marginProperties,
          [PERPS_EVENT_PROPERTY.COMPLETION_DURATION]: completionDuration,
        });

        // Invalidate standalone caches so external hooks refresh
        this.#deps.cacheInvalidator.invalidate({ cacheType: 'positions' });
        this.#deps.cacheInvalidator.invalidate({ cacheType: 'accountState' });
      } else {
        // Track failure analytics for a non-throwing provider failure so the
        // terminal Risk Management event is emitted exactly once here (the
        // thrown path below handles exceptions).
        this.#deps.metrics.trackPerpsEvent(PerpsAnalyticsEvent.RiskManagement, {
          [PERPS_EVENT_PROPERTY.STATUS]: PERPS_EVENT_VALUE.STATUS.FAILED,
          ...marginProperties,
          [PERPS_EVENT_PROPERTY.COMPLETION_DURATION]: completionDuration,
          [PERPS_EVENT_PROPERTY.ERROR_MESSAGE]: resolveFailureErrorMessage(
            'update_margin',
            { result },
          ),
        });
      }

      this.#deps.tracer.endTrace({
        name: PerpsTraceNames.UpdateMargin,
        id: traceId,
        status: getTraceStatus(result.success),
        data: { success: result.success, error: result.error ?? '' },
      });

      return result;
    } catch (error) {
      const completionDuration = this.#deps.performance.now() - startTime;
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error';

      this.#deps.logger.error(
        ensureError(error, 'TradingService.updateMargin'),
        this.#getErrorContext(
          context,
          'updateMargin',
          {
            operation: PERPS_ERROR_OPERATION.PositionManagement,
            action: PERPS_ERROR_ACTION.UpdateMargin,
          },
          { symbol, amount },
        ),
      );

      // Track failure analytics
      this.#deps.metrics.trackPerpsEvent(PerpsAnalyticsEvent.RiskManagement, {
        [PERPS_EVENT_PROPERTY.STATUS]: PERPS_EVENT_VALUE.STATUS.FAILED,
        ...marginProperties,
        [PERPS_EVENT_PROPERTY.COMPLETION_DURATION]: completionDuration,
        [PERPS_EVENT_PROPERTY.ERROR_MESSAGE]: resolveFailureErrorMessage(
          'update_margin',
          { thrown: error },
        ),
      });

      this.#deps.tracer.endTrace({
        name: PerpsTraceNames.UpdateMargin,
        id: traceId,
        status: 'error',
        data: { success: false, error: errorMessage },
      });

      throw error;
    }
  }

  /**
   * Flip position (reverse direction while keeping size and leverage)
   *
   * @param options - The configuration options.
   * @param options.provider - The perps provider instance.
   * @param options.position - The position data.
   * @param options.trackingData - Optional tracking data for analytics events.
   * @param options.context - The service context for dependencies.
   * @returns The result of the operation.
   */
  async flipPosition(options: {
    provider: PerpsProvider;
    position: Position;
    trackingData?: TrackingData;
    /** Saved max slippage. Core's market default applies when absent. */
    maxSlippageBps?: number;
    context: ServiceContext;
  }): Promise<OrderResult> {
    const { provider, position, trackingData, maxSlippageBps, context } =
      options;
    const traceId = uuidv4();
    const startTime = this.#deps.performance.now();
    const flipIntentProperties = this.#buildTradeIntentProperties({
      orderType: 'market',
    });

    try {
      this.#deps.tracer.trace({
        name: PerpsTraceNames.FlipPosition,
        id: traceId,
        op: PerpsTraceOperations.PositionManagement,
        tags: {
          provider: context.tracingContext.provider,
          symbol: position.symbol,
          isTestnet: String(context.tracingContext.isTestnet),
        },
      });

      // Calculate flip parameters
      const positionSize = Math.abs(parseFloat(position.size));
      const isCurrentlyLong = parseFloat(position.size) > 0;
      const oppositeDirection = !isCurrentlyLong;

      const flipSize = positionSize * 2;

      // Direction-specific flip action, shared by the submitted and terminal events
      const flipAction = isCurrentlyLong
        ? PERPS_EVENT_VALUE.ACTION.FLIP_LONG_TO_SHORT
        : PERPS_EVENT_VALUE.ACTION.FLIP_SHORT_TO_LONG;

      // Create order params for flip
      // Use 2x position size: 1x to close current position + 1x to open opposite position.
      // Do not pass the position entry price as currentPrice: the provider must fetch
      // live market data for validation and IOC pricing.
      // Carry the position venue so aggregated placeOrder reaches the same
      // provider the fee grant below is scoped to.
      const orderParams: OrderParams = {
        symbol: position.symbol,
        isBuy: oppositeDirection,
        size: flipSize.toString(),
        orderType: 'market',
        leverage: position.leverage?.value,
        ...(position.providerId === undefined
          ? {}
          : { providerId: position.providerId }),
        maxSlippageBps:
          maxSlippageBps ?? ORDER_SLIPPAGE_CONFIG.DefaultMarketSlippageBps,
        // Lighter placeOrder otherwise logs order_management/place_order and
        // marks the result reported, which drops this flip from flip filters.
        // Close already suppresses that provider report. One Sentry event remains.
        deferProviderErrorReport: true,
      };

      // Emit submitted event before the provider round-trip, keeping flip
      // trades aligned with the consolidated placeOrder pipeline.
      this.#trackSubmitted(PerpsAnalyticsEvent.TradeTransaction, {
        [PERPS_EVENT_PROPERTY.ASSET]: position.symbol,
        [PERPS_EVENT_PROPERTY.DIRECTION]: oppositeDirection
          ? PERPS_EVENT_VALUE.DIRECTION.LONG
          : PERPS_EVENT_VALUE.DIRECTION.SHORT,
        ...flipIntentProperties,
        ...(orderParams.leverage !== undefined && {
          [PERPS_EVENT_PROPERTY.LEVERAGE]: orderParams.leverage,
        }),
        [PERPS_EVENT_PROPERTY.ORDER_SIZE]: positionSize,
        [PERPS_EVENT_PROPERTY.ACTION]: flipAction,
        ...this.#buildAttributionProperties(
          trackingData,
          position.leverage?.type,
        ),
      });

      // The flip order is 2x the position: one leg closes it, one opens the
      // opposite. `orderParams` deliberately carries no price, so the notional
      // comes from the position's own reported USD value.
      const flipNotionalUsd = this.#resolveOrderNotionalUsd({
        usdAmount: position.positionValue,
      });
      // Place flip order (HyperLiquid handles margin transfer automatically)
      const result = await this.#withFeeDiscount({
        provider,
        resolveFee: () =>
          this.#calculateFeeDiscountWithMeasurement(
            flipNotionalUsd === undefined ? undefined : flipNotionalUsd * 2,
            provider,
            context,
            position.providerId,
          ),
        operation: () => provider.placeOrder(orderParams),
      });

      const completionDuration = this.#deps.performance.now() - startTime;

      const executedPrice = parseFloat(
        result.averagePrice ?? position.entryPrice,
      );

      if (result.success) {
        // Update state on success
        if (context.stateManager) {
          context.stateManager.update((state) => {
            state.lastUpdateTimestamp = Date.now();
          });
        }

        // Track success analytics with direction-specific flip action
        this.#deps.metrics.trackPerpsEvent(
          PerpsAnalyticsEvent.TradeTransaction,
          {
            [PERPS_EVENT_PROPERTY.STATUS]: PERPS_EVENT_VALUE.STATUS.EXECUTED,
            [PERPS_EVENT_PROPERTY.ASSET]: position.symbol,
            [PERPS_EVENT_PROPERTY.DIRECTION]: oppositeDirection
              ? PERPS_EVENT_VALUE.DIRECTION.LONG
              : PERPS_EVENT_VALUE.DIRECTION.SHORT,
            ...flipIntentProperties,
            ...(orderParams.leverage !== undefined && {
              [PERPS_EVENT_PROPERTY.LEVERAGE]: orderParams.leverage,
            }),
            [PERPS_EVENT_PROPERTY.ORDER_SIZE]: positionSize,
            [PERPS_EVENT_PROPERTY.COMPLETION_DURATION]: completionDuration,
            [PERPS_EVENT_PROPERTY.ACTION]: flipAction,
            [PERPS_EVENT_PROPERTY.ORDER_VALUE]: positionSize * executedPrice,
            // MetaMask fee on flip trades
            ...(trackingData?.metamaskFee !== undefined && {
              [PERPS_EVENT_PROPERTY.METAMASK_FEE]: trackingData.metamaskFee,
            }),
            ...(trackingData?.vipTier !== undefined && {
              [PERPS_EVENT_PROPERTY.VIP_TIER]: trackingData.vipTier,
            }),
            ...(trackingData?.vipDiscount !== undefined && {
              [PERPS_EVENT_PROPERTY.VIP_DISCOUNT]: trackingData.vipDiscount,
            }),
            ...this.#buildAttributionProperties(
              trackingData,
              position.leverage?.type,
            ),
          },
        );

        // Invalidate standalone caches so external hooks refresh
        this.#deps.cacheInvalidator.invalidate({ cacheType: 'positions' });
        this.#deps.cacheInvalidator.invalidate({ cacheType: 'accountState' });
      } else {
        // Provider rejected the flip without throwing: emit a terminal failed
        // event so every submitted flip is paired with executed or failed.
        this.#deps.metrics.trackPerpsEvent(
          PerpsAnalyticsEvent.TradeTransaction,
          {
            [PERPS_EVENT_PROPERTY.STATUS]: PERPS_EVENT_VALUE.STATUS.FAILED,
            [PERPS_EVENT_PROPERTY.ASSET]: position.symbol,
            ...flipIntentProperties,
            [PERPS_EVENT_PROPERTY.ACTION]: flipAction,
            [PERPS_EVENT_PROPERTY.COMPLETION_DURATION]: completionDuration,
            [PERPS_EVENT_PROPERTY.ERROR_MESSAGE]: resolveFailureErrorMessage(
              'flip_position',
              { result },
            ),
            ...(trackingData?.vipTier !== undefined && {
              [PERPS_EVENT_PROPERTY.VIP_TIER]: trackingData.vipTier,
            }),
            ...(trackingData?.vipDiscount !== undefined && {
              [PERPS_EVENT_PROPERTY.VIP_DISCOUNT]: trackingData.vipDiscount,
            }),
            ...this.#buildAttributionProperties(
              trackingData,
              position.leverage?.type,
            ),
          },
        );

        if (
          !isSilentFlipResult(result.error) &&
          !wasProviderErrorReported(result)
        ) {
          this.#deps.logger.error(
            getProviderErrorCause(result) ??
              ensureError(result.error, 'TradingService.flipPosition'),
            this.#getErrorContext(
              context,
              'flipPosition',
              {
                operation: PERPS_ERROR_OPERATION.PositionManagement,
                action: PERPS_ERROR_ACTION.FlipPosition,
              },
              {
                symbol: position.symbol,
                providerError: result.error ?? 'Unknown error',
              },
            ),
          );
        }
      }

      this.#deps.tracer.endTrace({
        name: PerpsTraceNames.FlipPosition,
        id: traceId,
        status: getTraceStatus(result.success),
        data: { success: result.success ?? false, error: result.error ?? '' },
      });

      return result;
    } catch (error) {
      const completionDuration = this.#deps.performance.now() - startTime;
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error';

      this.#deps.logger.error(
        ensureError(error, 'TradingService.flipPosition'),
        this.#getErrorContext(
          context,
          'flipPosition',
          {
            operation: PERPS_ERROR_OPERATION.PositionManagement,
            action: PERPS_ERROR_ACTION.FlipPosition,
          },
          { symbol: position.symbol },
        ),
      );

      // Track failure analytics with direction-specific flip action
      const wasLong = parseFloat(position.size) > 0;
      const failFlipAction = wasLong
        ? PERPS_EVENT_VALUE.ACTION.FLIP_LONG_TO_SHORT
        : PERPS_EVENT_VALUE.ACTION.FLIP_SHORT_TO_LONG;

      this.#deps.metrics.trackPerpsEvent(PerpsAnalyticsEvent.TradeTransaction, {
        [PERPS_EVENT_PROPERTY.STATUS]: PERPS_EVENT_VALUE.STATUS.FAILED,
        [PERPS_EVENT_PROPERTY.ASSET]: position.symbol,
        ...flipIntentProperties,
        [PERPS_EVENT_PROPERTY.ACTION]: failFlipAction,
        [PERPS_EVENT_PROPERTY.COMPLETION_DURATION]: completionDuration,
        [PERPS_EVENT_PROPERTY.ERROR_MESSAGE]: resolveFailureErrorMessage(
          'flip_position',
          { thrown: error },
        ),
        ...(trackingData?.vipTier !== undefined && {
          [PERPS_EVENT_PROPERTY.VIP_TIER]: trackingData.vipTier,
        }),
        ...(trackingData?.vipDiscount !== undefined && {
          [PERPS_EVENT_PROPERTY.VIP_DISCOUNT]: trackingData.vipDiscount,
        }),
        ...this.#buildAttributionProperties(
          trackingData,
          position.leverage?.type,
        ),
      });

      this.#deps.tracer.endTrace({
        name: PerpsTraceNames.FlipPosition,
        id: traceId,
        status: 'error',
        data: { success: false, error: errorMessage },
      });

      throw error;
    }
  }
}
