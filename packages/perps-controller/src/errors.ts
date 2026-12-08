import { PERPS_ERROR_CODES } from './perpsErrorCodes.js';
import type { PerpsErrorCode } from './perpsErrorCodes.js';
import type {
  BatchCancelChase,
  Funding,
  Order,
  OrderFill,
  PerpsProviderType,
  RawLedgerUpdate,
  UserHistoryItem,
} from './types/index.js';

/**
 * Details for a local price movement rejection.
 *
 * The numeric values are kept unformatted so clients can localize and format
 * them for their own surfaces while the legacy error string remains available.
 */
export type PriceMovedErrorDetails = {
  code: typeof PERPS_ERROR_CODES.PRICE_MOVED;
  priceDeltaBps: number;
  maxSlippageBps: number;
  expectedPrice: number;
  currentPrice: number;
};

/**
 * Provider context for a normalized Hyperliquid failure.
 *
 * Raw venue messages are deliberately excluded because result details cross
 * the client boundary. The original failure is retained as the error cause for
 * telemetry instead.
 */
export type HyperLiquidErrorDetails = {
  code: Exclude<PerpsErrorCode, typeof PERPS_ERROR_CODES.PRICE_MOVED>;
  provider: 'hyperliquid';
};

export type PerpsErrorDetails =
  | PriceMovedErrorDetails
  | HyperLiquidErrorDetails;

export type PerpsErrorResultFields = {
  errorCode?: PerpsErrorCode;
  errorDetails?: PerpsErrorDetails;
};

/**
 * Error that preserves a stable client-facing code and optional structured
 * details across provider and controller error boundaries.
 */
export class PerpsControllerError extends Error {
  readonly errorCode: PerpsErrorCode;

  readonly errorDetails?: PerpsErrorDetails;

  constructor(
    errorCode: PerpsErrorCode,
    message: string,
    errorDetails?: PerpsErrorDetails,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'PerpsControllerError';
    this.errorCode = errorCode;
    this.errorDetails = errorDetails;
  }
}

/**
 * Check whether the orders source is waiting to resume with a trading key.
 *
 * @param error - The subscription error.
 * @returns Whether the venue will resume the existing subscription.
 */
export function isOrdersStreamPaused(error: Error): boolean {
  return (
    error instanceof PerpsControllerError &&
    error.errorCode === PERPS_ERROR_CODES.ORDERS_STREAM_PAUSED
  );
}

/**
 * Creates a normalized local price movement error.
 *
 * @param params - Price movement context.
 * @param params.expectedPrice - Price used when the order was sized.
 * @param params.currentPrice - Current price used for submission.
 * @param params.formattedExpectedPrice - Provider-formatted expected price.
 * @param params.formattedCurrentPrice - Provider-formatted current price.
 * @param params.priceDeltaBps - Absolute price movement in basis points.
 * @param params.maxSlippageBps - Maximum allowed movement in basis points.
 * @returns A structured price movement error.
 */
export function createPriceMovedError(params: {
  expectedPrice: number;
  currentPrice: number;
  formattedExpectedPrice: string;
  formattedCurrentPrice: string;
  priceDeltaBps: number;
  maxSlippageBps: number;
}): PerpsControllerError {
  const {
    expectedPrice,
    currentPrice,
    formattedExpectedPrice,
    formattedCurrentPrice,
    priceDeltaBps,
    maxSlippageBps,
  } = params;

  return new PerpsControllerError(
    PERPS_ERROR_CODES.PRICE_MOVED,
    `Price moved too much: ${priceDeltaBps.toFixed(0)} bps (max: ${maxSlippageBps} bps). ` +
      `Expected: ${formattedExpectedPrice}, Current: ${formattedCurrentPrice}`,
    {
      code: PERPS_ERROR_CODES.PRICE_MOVED,
      priceDeltaBps,
      maxSlippageBps,
      expectedPrice,
      currentPrice,
    },
  );
}

/**
 * Creates the error a provider raises when it cannot replace one position
 * TP/SL leg on its own.
 *
 * @returns A typed `TPSL_LEG_REPLACE_UNSUPPORTED` error.
 */
export function createTpslLegReplaceUnsupportedError(): PerpsControllerError {
  return new PerpsControllerError(
    PERPS_ERROR_CODES.TPSL_LEG_REPLACE_UNSUPPORTED,
    PERPS_ERROR_CODES.TPSL_LEG_REPLACE_UNSUPPORTED,
  );
}

/**
 * Classify a strict history read failure without exposing a venue message.
 *
 * @param cause - The original provider error for diagnostics.
 * @param errorCode - The provider's classification, if more specific than HISTORY_FAILED.
 * @returns A history read error with a stable client-facing code.
 */
export function createHistoryReadError(
  cause: unknown,
  errorCode: PerpsErrorCode = PERPS_ERROR_CODES.HISTORY_FAILED,
): PerpsControllerError {
  return new PerpsControllerError(errorCode, errorCode, undefined, { cause });
}

type VenueReadFailure<TFailure extends object> = {
  providerId: PerpsProviderType;
} & TFailure;

type OrderReadFailure = VenueReadFailure<{ error: string }>;

type HistoryReadFailure = VenueReadFailure<{ errorCode: PerpsErrorCode }>;

/** Strict discovery was incomplete; known venue orders and local handles remain usable. */
export class OrderDiscoveryError extends Error {
  readonly orders: Order[];

  readonly chases: BatchCancelChase[];

  readonly failures: OrderReadFailure[];

  constructor(options: {
    orders?: Order[];
    chases?: BatchCancelChase[];
    failures: OrderReadFailure[];
  }) {
    super(
      options.failures
        .map(({ providerId, error }) => `${providerId}: ${error}`)
        .join('; '),
    );
    this.name = 'OrderDiscoveryError';
    this.orders = options.orders ?? [];
    this.chases = options.chases ?? [];
    this.failures = options.failures;
  }
}

type HistoryPartial =
  | { method: 'getFunding'; rows: readonly Funding[] }
  | { method: 'getOrderFills' | 'getOrFetchFills'; rows: readonly OrderFill[] }
  | {
      method: 'getUserNonFundingLedgerUpdates';
      rows: readonly RawLedgerUpdate[];
    }
  | { method: 'getUserHistory'; rows: readonly UserHistoryItem[] };

/** A strict history read was incomplete; successfully fetched rows remain usable. */
export class HistoryDiscoveryError extends PerpsControllerError {
  readonly partial: HistoryPartial;

  get rows(): HistoryPartial['rows'] {
    return this.partial.rows;
  }

  readonly failures: readonly HistoryReadFailure[];

  constructor(options: {
    partial: HistoryPartial;
    failures: readonly HistoryReadFailure[];
  }) {
    const first = options.failures[0]?.errorCode;
    const code =
      first && options.failures.every(({ errorCode }) => errorCode === first)
        ? first
        : PERPS_ERROR_CODES.HISTORY_FAILED;
    super(code, code);
    this.name = 'HistoryDiscoveryError';
    this.partial = options.partial;
    this.failures = options.failures;
  }
}
