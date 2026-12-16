import type { AnalyticsControllerTrackEventAction } from '@metamask/analytics-controller';
import type { Messenger } from '@metamask/messenger';
import { errorCodes } from '@metamask/rpc-errors';
import type { Json } from '@metamask/utils';

/**
 * Non-EVM `wallet_invokeMethod` methods that put a transaction on chain, whose
 * failures are reported as `Dapp Transaction Failed`.
 */
const TransactionMethods: ReadonlySet<string> = new Set([
  'signTransaction',
  'signAndSendTransaction',
  'signPsbt',
  'sendTransfer',
  'broadcastPsbt',
]);

/**
 * Stage of the non-EVM dapp transaction lifecycle at which a failure occurred.
 */
// oxlint-disable-next-line no-redeclare
export const DappTransactionFailurePhase = {
  Validation: 'validation',
  Confirmation: 'confirmation',
  SnapRpc: 'snap_rpc',
  Broadcast: 'broadcast',
  Unknown: 'unknown',
} as const;

export type DappTransactionFailurePhase =
  (typeof DappTransactionFailurePhase)[keyof typeof DappTransactionFailurePhase];

/**
 * Stable machine-readable reason for a failed non-EVM dapp transaction.
 */
export const DappTransactionErrorCode = {
  UserRejected: 'user_rejected',
  Unknown: 'unknown',
} as const;

const FailurePhases: ReadonlySet<string> = new Set(
  Object.values(DappTransactionFailurePhase),
);

/**
 * JSON-RPC codes thrown by the MultichainRoutingService before the request
 * reaches a Snap: no account was found for the scope (`invalidParams`) or no
 * Snap can service the request (`methodNotFound`).
 */
const PreSnapErrorCodes: ReadonlySet<number> = new Set([
  errorCodes.rpc.methodNotFound,
  errorCodes.rpc.invalidParams,
]);

export type DappTransactionErrorClassification = {
  /** Lifecycle stage the failure occurred at. */
  failurePhase: DappTransactionFailurePhase;
  /** Machine-readable reason for the failure. */
  errorCode: string;
};

/**
 * The messenger used to deliver the `Dapp Transaction Failed` event.
 */
type DappTransactionFailedMessenger = Messenger<
  string,
  AnalyticsControllerTrackEventAction
>;

/**
 * Check whether a `wallet_invokeMethod` method is one whose failures are
 * reported as `Dapp Transaction Failed`.
 *
 * @param method - The method of the wrapped request.
 * @returns Whether the method puts a transaction on chain.
 */
export function isDappTransactionMethod(method: string): boolean {
  return TransactionMethods.has(method);
}

/**
 * Classify a failed non-EVM dapp transaction request into the failure axes
 * recorded on `Dapp Transaction Failed`, mirroring the `Send Failed`
 * conventions.
 *
 * A `4001` rejection is always reported as a confirmation-phase user
 * rejection, so cancelled attempts stay countable and can be filtered out by
 * `error_code`. A Snap that reaches a failure can tag the request with
 * `data.failure_phase` and `data.error_code`; those tags win over inference.
 * Routing failures thrown before a Snap is reached are reported as
 * `validation`. Anything else is attributed to the Snap RPC call.
 *
 * @param error - The error thrown by, or the `error` envelope resolved by, the
 * non-EVM transaction request.
 * @returns The error code and failure phase to report.
 */
export function classifyDappTransactionError(
  error: unknown,
): DappTransactionErrorClassification {
  const { code, data } = (error ?? {}) as {
    code?: unknown;
    data?: { failure_phase?: unknown; error_code?: unknown };
  };

  if (code === errorCodes.provider.userRejectedRequest) {
    return {
      failurePhase: DappTransactionFailurePhase.Confirmation,
      errorCode: DappTransactionErrorCode.UserRejected,
    };
  }

  const taggedPhase = data?.failure_phase;
  let failurePhase: DappTransactionFailurePhase;
  if (isFailurePhase(taggedPhase)) {
    failurePhase = taggedPhase;
  } else if (isPreSnapErrorCode(code)) {
    failurePhase = DappTransactionFailurePhase.Validation;
  } else {
    failurePhase = DappTransactionFailurePhase.SnapRpc;
  }

  const taggedErrorCode = data?.error_code;
  let errorCode: string;
  if (typeof taggedErrorCode === 'string') {
    errorCode = taggedErrorCode;
  } else if (typeof code === 'number') {
    errorCode = String(code);
  } else if (typeof code === 'string' && code.length > 0) {
    errorCode = code;
  } else {
    errorCode = DappTransactionErrorCode.Unknown;
  }

  return { failurePhase, errorCode };
}

/**
 * Check whether a resolved `wallet_invokeMethod` result carries an SEP-43
 * style error envelope, i.e. a request that failed without throwing.
 *
 * @param result - The result resolved by the non-EVM transaction request.
 * @returns Whether the result is an object with an `error` object.
 */
export function isDappTransactionErrorEnvelope(
  result: Json,
): result is { error: Json } {
  return (
    typeof result === 'object' &&
    result !== null &&
    !Array.isArray(result) &&
    typeof result.error === 'object' &&
    result.error !== null
  );
}

/**
 * Emit a `Dapp Transaction Failed` analytics event for a failed non-EVM dapp
 * transaction request.
 *
 * Delivery is best-effort: a failure to track the event is swallowed so that
 * it cannot change the outcome of the RPC request.
 *
 * @param messenger - The messenger.
 * @param args - The arguments.
 * @param args.origin - The origin of the requesting dapp.
 * @param args.scope - The CAIP-2 scope the request was made on.
 * @param args.method - The method of the wrapped request that failed.
 * @param args.error - The error thrown by, or the `error` envelope resolved
 * by, the non-EVM transaction request.
 * @param args.getMetricsOrigin - An optional function that maps the request
 * origin to the origin reported on the event.
 */
export function trackDappTransactionFailed(
  messenger: DappTransactionFailedMessenger,
  {
    origin,
    scope,
    method,
    error,
    getMetricsOrigin,
  }: {
    origin: string;
    scope: string;
    method: string;
    error: unknown;
    getMetricsOrigin?: (origin: string) => string;
  },
): void {
  const { failurePhase, errorCode } = classifyDappTransactionError(error);

  try {
    const metricsOrigin = getMetricsOrigin?.(origin) ?? origin;
    messenger.call('AnalyticsController:trackEvent', {
      name: 'Dapp Transaction Failed',
      properties: {
        anonymous: true,
        failure_phase: failurePhase,
        error_code: errorCode,
        origin: metricsOrigin,
        chain_id_caip: scope,
        method,
      },
      sensitiveProperties: {},
      saveDataRecording: false,
      hasProperties: true,
    });
  } catch (trackError) {
    // An analytics failure must not change the outcome of the RPC request.
    console.error('Failed to track Dapp Transaction Failed event', trackError);
  }
}

function isFailurePhase(value: unknown): value is DappTransactionFailurePhase {
  return typeof value === 'string' && FailurePhases.has(value);
}

function isPreSnapErrorCode(code: unknown): boolean {
  return typeof code === 'number' && PreSnapErrorCodes.has(code);
}
