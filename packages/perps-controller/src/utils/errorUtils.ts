/**
 * Utility functions for error handling across Perps controller code.
 * Includes generic error helpers and Perps error classification helpers.
 */
import { hasProperty } from '@metamask/type-utils';

import { PerpsControllerError } from '../errors.js';
import type { HyperLiquidErrorDetails } from '../errors.js';
import { isPerpsErrorCode, PERPS_ERROR_CODES } from '../perpsErrorCodes.js';
import { hasErrorInCauseChain } from '../services/causeChain.js';
import { getSigningFailureCode } from '../services/signingErrors.js';

const HYPERLIQUID_ERROR_MAPPINGS: readonly {
  pattern: RegExp;
  code: HyperLiquidErrorDetails['code'];
}[] = [
  // Keep specific post-only rejections ahead of generic failure patterns.
  {
    pattern: /post only order would have immediately matched/iu,
    code: PERPS_ERROR_CODES.ORDER_POST_ONLY_WOULD_CROSS,
  },
  {
    pattern:
      /only post-only orders allowed immediately after network upgrade/iu,
    code: PERPS_ERROR_CODES.ORDER_POST_ONLY_WINDOW,
  },
  {
    // Hyperliquid cannot distinguish never placed, already cancelled, and filled
    // here. Share this classification with strategy cancels, and do not match
    // "filled" alone: a partial fill can still leave an order resting.
    pattern: /never placed|already cancel(?:ed|led)|(?:order|twap) not found/iu,
    code: PERPS_ERROR_CODES.ORDER_NO_LONGER_OPEN,
  },
  {
    pattern:
      /isolated position does not have sufficient margin available to decrease leverage|cannot reduce.*leverage|leverage reduction/iu,
    code: PERPS_ERROR_CODES.ORDER_LEVERAGE_REDUCTION_FAILED,
  },
  {
    pattern: /multi-sig required|multisig required/iu,
    code: PERPS_ERROR_CODES.EXCHANGE_MULTI_SIG_REQUIRED,
  },
  {
    pattern: /must deposit before performing actions/iu,
    code: PERPS_ERROR_CODES.EXCHANGE_ACCOUNT_NOT_FOUND,
  },
  {
    pattern: /invalid nonce/iu,
    code: PERPS_ERROR_CODES.EXCHANGE_INVALID_NONCE,
  },
  {
    pattern: /order must have minimum value/iu,
    code: PERPS_ERROR_CODES.ORDER_SIZE_MIN,
  },
  {
    pattern: /timeout|timed out/iu,
    code: PERPS_ERROR_CODES.CONNECTION_TIMEOUT,
  },
  {
    pattern:
      /service unavailable|temporarily unavailable|\bstatus(?: code)?\s*[:=]?\s*503\b|\bhttp(?:\/\d(?:\.\d)?)?\s+503\b/iu,
    code: PERPS_ERROR_CODES.SERVICE_UNAVAILABLE,
  },
  {
    pattern: /network error|fetch failed|connection failed/iu,
    code: PERPS_ERROR_CODES.NETWORK_ERROR,
  },
  {
    pattern: /rate limit|too many .*requests|throttl/iu,
    code: PERPS_ERROR_CODES.RATE_LIMIT_EXCEEDED,
  },
  {
    pattern: /margin available|not enough margin|insufficient margin/iu,
    code: PERPS_ERROR_CODES.INSUFFICIENT_MARGIN,
  },
  {
    // "builder has insufficient balance" is the venue's builder-fee refusal,
    // not the user's balance. It stays UNKNOWN_ERROR.
    pattern: /(?<!builder has )insufficient balance|not enough balance/iu,
    code: PERPS_ERROR_CODES.INSUFFICIENT_BALANCE,
  },
  {
    pattern: /reduce only|reduce-only|reduceOnly/iu,
    code: PERPS_ERROR_CODES.REDUCE_ONLY_VIOLATION,
  },
  {
    pattern: /position would flip|would flip position/iu,
    code: PERPS_ERROR_CODES.POSITION_WOULD_FLIP,
  },
  {
    pattern: /no position found/iu,
    code: PERPS_ERROR_CODES.POSITION_NOT_FOUND,
  },
  {
    pattern: /slippage|price moved too much/iu,
    code: PERPS_ERROR_CODES.SLIPPAGE_EXCEEDED,
  },
  {
    pattern:
      /could not immediately match|insufficient liquidity|no liquidity|IOC.*cancel/iu,
    code: PERPS_ERROR_CODES.IOC_CANCEL,
  },
  {
    pattern: /order rejected|rejected order/iu,
    code: PERPS_ERROR_CODES.ORDER_REJECTED,
  },
];

/**
 * Detects expected cancellation/abort errors that should not be reported to Sentry.
 * These occur during normal navigation or view teardown when in-flight fetch requests
 * are cancelled via AbortController. The SDK also wraps aborts in its own transport
 * errors, so the original abort is matched anywhere in the `cause` chain.
 *
 * @param error - The error to check.
 * @returns True if the error, or any error in its cause chain, is an expected abort/cancellation.
 */
export function isAbortError(error: unknown): boolean {
  return hasErrorInCauseChain(error, (current) =>
    isAbortErrorMessage(current.name, current.message),
  );
}

/**
 * Check one error for the abort signatures shared by `AbortError` instances,
 * DOMExceptions, and engines that abort with a plain Error instead.
 *
 * @param name - The error's `name` property.
 * @param message - The error's `message` property.
 * @returns True when the name/message pair identifies an abort.
 */
function isAbortErrorMessage(name: string, message: string): boolean {
  return (
    name === 'AbortError' ||
    message.includes('signal is aborted') ||
    message.includes('The operation was aborted')
  );
}

/**
 * iOS URLSession connectivity codes. Numeric NSURLErrorDomain codes survive
 * localization, unlike English connectivity phrases.
 *
 * Left out on purpose: -999 cancelled, -1011 bad server response,
 * -1013 auth required, -1018 roaming off, -1020 data not allowed, -1022 ATS,
 * -1200 secure connection failed, -1202 to -1206 certificate. Android
 * net::ERR_CERT_* and net::ERR_SSL_* are the same failure class and also
 * stay reportable.
 */
const IOS_CONNECTIVITY_ERROR_CODES = {
  timedOut: -1001,
  cannotFindHost: -1003,
  cannotConnectToHost: -1004,
  networkConnectionLost: -1005,
  notConnectedToInternet: -1009,
} as const;

const IOS_CONNECTIVITY_ERROR_PATTERN = new RegExp(
  String.raw`NSURLErrorDomain Code=(${Object.values(
    IOS_CONNECTIVITY_ERROR_CODES,
  ).join('|')})\b`,
  'u',
);

/**
 * Android TLS/certificate net::ERR_* codes. These are kept out of the
 * connectivity class: a rejected certificate points at a misconfigured
 * endpoint or traffic interception and stays reportable. The exclusion also
 * covers transport messages that merely quote a certificate failure, such as
 * a "connection reset" wrapper around a certificate cause.
 */
const DEVICE_TLS_ERROR_PATTERN = /net::ERR_(?:CERT|SSL)_/iu;

/**
 * Chromium/Cronet net::ERR_* codes that identify device-side connectivity
 * failures. An explicit allowlist keeps everything else reportable: codes
 * like ERR_TOO_MANY_REDIRECTS, ERR_BLOCKED_BY_CLIENT or the TLS-class
 * ERR_PROXY_CERTIFICATE_INVALID / ERR_INSECURE_RESPONSE /
 * ERR_BAD_SSL_CLIENT_AUTH_CERT point at the endpoint, a proxy or
 * interception rather than the device's connection.
 */
const CRONET_CONNECTIVITY_CODES = [
  'NAME_NOT_RESOLVED',
  'NAME_RESOLUTION_FAILED',
  'DNS_TIMED_OUT',
  'INTERNET_DISCONNECTED',
  'NETWORK_CHANGED',
  'ADDRESS_UNREACHABLE',
  'CONNECTION_REFUSED',
  'CONNECTION_RESET',
  'CONNECTION_ABORTED',
  'CONNECTION_CLOSED',
  'CONNECTION_TIMED_OUT',
  'TIMED_OUT',
  'PROXY_CONNECTION_FAILED',
  'TUNNEL_CONNECTION_FAILED',
] as const;

const CRONET_CONNECTIVITY_PATTERN = new RegExp(
  String.raw`net::ERR_(?:${CRONET_CONNECTIVITY_CODES.join('|')})\b`,
  'iu',
);

/**
 * Browser fetch rejections at the network level, one wording per engine.
 * Matched exactly so app-level errors such as "Failed to fetch related
 * tags" (a non-OK HTTP response) or "Failed to fetch dynamically imported
 * module" keep reaching Sentry.
 */
const BROWSER_FETCH_NETWORK_ERROR_PATTERNS: readonly RegExp[] = [
  /^(?:TypeError: )?Failed to fetch$/u, // Chromium
  /^(?:TypeError: )?NetworkError when attempting to fetch resource$/u, // Firefox
  /^Load failed$/u, // Safari / WebKit
];

/**
 * Patterns that identify transient device-side connectivity failures rather
 * than application bugs. They surface differently across transports (Android
 * Cronet via nitro-fetch, React Native default fetch, iOS URLSession, browser
 * fetch), so we match the substrings each of them emits.
 */
const DEVICE_NETWORK_ERROR_PATTERNS: readonly RegExp[] = [
  // Chromium/Cronet (Android nitro-fetch) connectivity codes. TLS codes are
  // excluded separately, before this list is consulted.
  CRONET_CONNECTIVITY_PATTERN,
  ...BROWSER_FETCH_NETWORK_ERROR_PATTERNS,
  // React Native default fetch (OkHttp / iOS). The browser fetch rejections
  // above are matched exactly, so app-level errors like "Failed to fetch
  // related tags" (a non-OK HTTP response) keep reaching Sentry.
  /Network request failed/iu,
  // Common cross-platform connectivity phrases.
  /connection (was |)(timed out|refused|reset|closed)/iu,
  // Request timeouts only. A bare "timeout" also matches response bodies.
  /request tim(?:ed |e ?)out/iu,
  /network is unreachable/iu,
  /(the )?internet connection appears to be offline/iu,
  /name (not resolved|resolution failed)/iu,
  /could not (connect|resolve host)/iu,
  IOS_CONNECTIVITY_ERROR_PATTERN,
];

/**
 * Determines whether an error represents a transient device-side network
 * failure (DNS resolution, offline device, connection reset/closed, request
 * timeout) as opposed to an application or venue problem. Device network
 * conditions are not actionable in Sentry, so callers downgrade them to
 * debug logging.
 *
 * The SDK wraps transport failures in its own errors (for example
 * `HttpRequestError: Unknown HTTP request error: ...`) and keeps the
 * original failure as `cause`, so the failure is matched anywhere in the
 * `cause` chain. Browser fetch rejections ("Failed to fetch", "Load
 * failed", ...) are matched by their exact engine wordings so app-level
 * "Failed to fetch ..." errors stay reportable. TLS/certificate failures
 * are excluded so they remain reportable even when an outer message also
 * mentions connectivity.
 *
 * Only `Error` messages are classified; other thrown values have no
 * meaningful message to match.
 *
 * @param error - The caught error (Error, or any other thrown value).
 * @returns True when the error, or any error in its cause chain, looks like a
 * device connectivity failure.
 */
export function isDeviceNetworkError(error: unknown): boolean {
  if (
    hasErrorInCauseChain(error, (current) =>
      DEVICE_TLS_ERROR_PATTERN.test(current.message),
    )
  ) {
    return false;
  }
  return hasErrorInCauseChain(error, (current) =>
    DEVICE_NETWORK_ERROR_PATTERNS.some((pattern) =>
      pattern.test(current.message),
    ),
  );
}

/**
 * Detects keyring-locked errors, including SDK-wrapped errors that preserve the
 * original error in `cause`.
 *
 * @param error - The error to check.
 * @returns True if any error in the cause chain is KEYRING_LOCKED.
 */
export function isKeyringLockedError(error: unknown): boolean {
  return hasErrorInCauseChain(
    error,
    (current) => current.message === PERPS_ERROR_CODES.KEYRING_LOCKED,
  );
}

/**
 * Ensures we have a proper Error object for logging.
 * Converts unknown/string errors to proper Error instances.
 * Handles undefined/null specially for better Sentry context.
 *
 * @param error - The caught error (could be Error, string, or unknown)
 * @param context - Optional context string to help identify the source of the error
 * @returns A proper Error instance
 */
export function ensureError(error: unknown, context?: string): Error {
  if (error instanceof Error) {
    return error;
  }
  // Handle undefined/null specifically for better error context
  // e.g. Hyperliquid SDK may reject with undefined when AbortSignal.reason is not set
  if (error === undefined || error === null) {
    const baseMessage = 'Unknown error (no details provided)';
    return new Error(context ? `${baseMessage} [${context}]` : baseMessage);
  }
  if (typeof error === 'string') {
    return new Error(error);
  }
  return new Error(
    typeof error === 'object' && error !== null && hasProperty(error, 'message')
      ? String(error.message)
      : 'Unknown error',
  );
}

/**
 * Hyperliquid rejects user-scoped exchange writes (`agentSetAbstraction`,
 * `setReferrer`, ...) with this exact message when the
 * wallet has never funded a Hyperliquid account. It is a benign pre-account
 * state, not an error we should forward to Sentry.
 *
 * @param error - The caught error.
 * @returns True if the error matches the Hyperliquid "user not on chain yet" rejection.
 */
export function isHyperLiquidUserNotFoundError(error: unknown): boolean {
  const lower = ensureError(error).message.toLowerCase();
  return (
    lower.includes('user or api wallet') && lower.includes('does not exist')
  );
}

/**
 * Hyperliquid rejects every single-signer exchange write for an account that
 * has been converted to multi-sig (`ApiRequestError: Multi-sig required`).
 * MetaMask signs Perps actions with a single agent/user wallet, so this is a
 * permanent account-shape condition rather than a failure we should retry or
 * forward to Sentry. Only the hyphenated spelling has been observed from the
 * venue; the unhyphenated variant is matched defensively.
 *
 * @param error - The caught error.
 * @returns True if the error indicates multi-sig signing is required.
 */
export function isHyperLiquidMultiSigRequiredError(error: unknown): boolean {
  const cause = ensureError(error);
  const lower = cause.message.toLowerCase();
  return (
    getHyperLiquidWriteGuardCode(cause) ===
      PERPS_ERROR_CODES.EXCHANGE_MULTI_SIG_REQUIRED ||
    lower.includes('multi-sig required') ||
    lower.includes('multisig required')
  );
}

const HYPERLIQUID_WRITE_GUARD_CODES = [
  PERPS_ERROR_CODES.EXCHANGE_MULTI_SIG_REQUIRED,
  PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE,
  // Thrown inside signing for a TP/SL replacement. The SDK wraps them, and
  // the public result still has to name the refusal after restoration.
  PERPS_ERROR_CODES.PROVIDER_NOT_AVAILABLE,
  PERPS_ERROR_CODES.TPSL_UPDATE_FAILED,
] as const;

type HyperLiquidWriteGuardCode = (typeof HYPERLIQUID_WRITE_GUARD_CODES)[number];

/**
 * Read a local write refusal, including one the SDK wrapped while signing.
 *
 * @param error - The caught failure.
 * @returns The local refusal code, when present.
 */
export function getHyperLiquidWriteGuardCode(
  error: unknown,
): HyperLiquidWriteGuardCode | undefined {
  const sdkError = ensureError(error);
  const refusal =
    sdkError.name === 'AbstractWalletError' ? sdkError.cause : sdkError;
  if (!(refusal instanceof Error)) {
    return undefined;
  }
  return HYPERLIQUID_WRITE_GUARD_CODES.find((code) => code === refusal.message);
}

/**
 * Normalize a Hyperliquid failure into the stable error contract exposed to
 * clients.
 *
 * Known venue messages receive actionable codes. A wallet signing failure,
 * which the SDK wraps in a generic error, is classified from its `cause`
 * chain. Unknown messages are replaced by `UNKNOWN_ERROR`, while every newly
 * normalized error keeps the original failure in `cause` for telemetry and
 * debugging.
 *
 * A `PerpsControllerError` that already carries details is returned as is, as
 * is `PRICE_MOVED`, whose numeric payload is computed locally. Any other
 * structured error without details is tagged with the provider so every
 * Hyperliquid result exposes the same details contract.
 *
 * @param error - Failure thrown by Hyperliquid or its SDK.
 * @returns A structured error safe to expose through provider results.
 */
export function normalizeHyperLiquidError(
  error: unknown,
): PerpsControllerError {
  if (error instanceof PerpsControllerError) {
    const { errorCode: structuredCode } = error;
    if (
      error.errorDetails !== undefined ||
      structuredCode === PERPS_ERROR_CODES.PRICE_MOVED
    ) {
      return error;
    }
    return new PerpsControllerError(
      structuredCode,
      structuredCode,
      { code: structuredCode, provider: 'hyperliquid' },
      { cause: error.cause ?? error },
    );
  }

  const cause = ensureError(error, 'normalizeHyperLiquidError');
  let errorCode: HyperLiquidErrorDetails['code'] | undefined;

  const guardCode = getHyperLiquidWriteGuardCode(cause);
  if (guardCode) {
    errorCode = guardCode;
  } else if (isHyperLiquidUserNotFoundError(cause)) {
    errorCode = PERPS_ERROR_CODES.EXCHANGE_ACCOUNT_NOT_FOUND;
  } else if (
    isPerpsErrorCode(cause.message) &&
    cause.message !== PERPS_ERROR_CODES.PRICE_MOVED
  ) {
    errorCode = cause.message;
  } else {
    errorCode =
      getSigningFailureCode(cause) ??
      HYPERLIQUID_ERROR_MAPPINGS.find(({ pattern }) =>
        pattern.test(cause.message),
      )?.code;
  }

  const normalizedCode = errorCode ?? PERPS_ERROR_CODES.UNKNOWN_ERROR;
  return new PerpsControllerError(
    normalizedCode,
    normalizedCode,
    {
      code: normalizedCode,
      provider: 'hyperliquid',
    },
    { cause },
  );
}
