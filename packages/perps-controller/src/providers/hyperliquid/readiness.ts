import { hasErrorInCauseChain } from '../../services/causeChain.js';
import type { ReadyToTradeResult } from '../../types/index.js';
import { normalizeHyperLiquidError } from '../../utils/errorUtils.js';
import { MILLISECONDS_PER_MINUTE } from './time.js';

/**
 * How long #ensureReady waits before running the unified-account setup again
 * after its lookup failed on the WebSocket transport. A socket that exhausted
 * its reconnect budget rejects every request until reconnect() or reinit, so
 * retrying on every #ensureReady entry only repeats the same failure.
 */
export const UNIFIED_ACCOUNT_TRANSPORT_RETRY_COOLDOWN_MS =
  MILLISECONDS_PER_MINUTE;

/**
 * Fixed messages the SDK gives a `WebSocketRequestError` raised on the client
 * side of the socket. Error frames the server sends back for a request carry
 * the server's own text instead.
 */
export const WEBSOCKET_CLIENT_FAILURE_MESSAGES = [
  'WebSocket connection permanently terminated',
  'WebSocket connection closed',
  'Request timed out after',
  'Request aborted',
  'Unknown error while making a WebSocket request',
];

/**
 * Whether the WebSocket transport, rather than the venue or the signer, failed
 * the request. The SDK raises `WebSocketRequestError` for client-side failures
 * (closed or terminated socket, timeout, abort), usually with the cause
 * attached, e.g. the `ReconnectingWebSocketError` (`RECONNECTION_LIMIT`,
 * `TERMINATED_BY_USER`) behind a terminated socket. It also uses
 * `WebSocketRequestError` for error frames the server sends back; those are
 * the venue's answer, have no cause and keep the server's text, so they are
 * not transport errors. The fixed messages cover client-side failures that
 * have no cause, including on engines that ignore `Error` `cause`.
 * `HyperLiquidSubscriptionService` keeps its own check for the same SDK errors
 * on the subscription paths.
 *
 * @param error - The caught error.
 * @returns True when the error, or one in its cause chain, is a WebSocket
 * transport error.
 */
export const isWebSocketTransportError = (error: unknown): boolean =>
  hasErrorInCauseChain(
    error,
    (current) =>
      current.name === 'ReconnectingWebSocketError' ||
      (current.name === 'WebSocketRequestError' &&
        (current.cause !== undefined ||
          WEBSOCKET_CLIENT_FAILURE_MESSAGES.some((message) =>
            current.message.startsWith(message),
          ))),
  );

/**
 * Build a normalized readiness failure without exposing venue text.
 *
 * @param error - The failure that prevented trading readiness.
 * @returns A not-ready result with the public error contract.
 */
export function createNotReadyResult(error: unknown): ReadyToTradeResult {
  const normalizedError = normalizeHyperLiquidError(error);
  return {
    ready: false,
    error: normalizedError.message,
    errorCode: normalizedError.errorCode,
    ...(normalizedError.errorDetails === undefined
      ? {}
      : { errorDetails: normalizedError.errorDetails }),
  };
}
