import { describe, expect, it } from 'vitest';

import { PerpsControllerError } from '../../../src/errors.js';
import { PERPS_ERROR_CODES } from '../../../src/perpsErrorCodes.js';
import {
  isAbortError,
  ensureError,
  isDeviceNetworkError,
  isHyperLiquidMultiSigRequiredError,
  isHyperLiquidUserNotFoundError,
  isKeyringLockedError,
  normalizeHyperLiquidError,
} from '../../../src/utils/errorUtils.js';

/**
 * Build an error shaped like the Hyperliquid SDK's `HttpRequestError` for a
 * fetch that failed before a response existed: the message embeds the cause
 * and the original failure rides along as `cause`.
 *
 * @param cause - The transport-level failure the SDK wrapped.
 * @returns An HttpRequestError-shaped error wrapping the cause.
 */
const httpTransportFailure = (cause: unknown): Error =>
  Object.assign(
    new Error(
      `Unknown HTTP request error: ${
        cause instanceof Error ? cause.message : String(cause)
      }`,
    ),
    { name: 'HttpRequestError', cause },
  );

describe('errorUtils', () => {
  describe('isAbortError', () => {
    it('returns true for Error with name AbortError', () => {
      const error = new Error('The operation was aborted');
      error.name = 'AbortError';

      expect(isAbortError(error)).toBe(true);
    });

    it('returns true for Error with "signal is aborted" message', () => {
      const error = new Error('AbortError: signal is aborted without reason');

      expect(isAbortError(error)).toBe(true);
    });

    it('returns true for Error with "The operation was aborted" message', () => {
      const error = new Error('The operation was aborted');

      expect(isAbortError(error)).toBe(true);
    });

    it('returns false for regular Error', () => {
      const error = new Error('Network timeout');

      expect(isAbortError(error)).toBe(false);
    });

    it('returns false for non-Error values', () => {
      expect(isAbortError('some string')).toBe(false);
      expect(isAbortError(null)).toBe(false);
      expect(isAbortError(undefined)).toBe(false);
      expect(isAbortError(42)).toBe(false);
    });

    it('returns false for DOMException with non-abort name', () => {
      const error = new Error('Something failed');
      error.name = 'TypeError';

      expect(isAbortError(error)).toBe(false);
    });

    it('returns true for an SDK error wrapping an abort cause', () => {
      const cause = new Error('The operation was aborted.');
      cause.name = 'AbortError';
      const error = Object.assign(new Error('Request aborted'), {
        name: 'HttpRequestError',
        cause,
      });

      expect(isAbortError(error)).toBe(true);
    });

    it('returns true for a cause chain carrying a non-abort abort message', () => {
      const cause = new Error('AbortError: signal is aborted without reason');
      const error = Object.assign(new Error('spot refresh failed'), {
        cause,
      });

      expect(isAbortError(error)).toBe(true);
    });

    it('returns false when only an unrelated error sits in the cause chain', () => {
      const error = Object.assign(new Error('request failed'), {
        cause: new Error('Insufficient margin'),
      });

      expect(isAbortError(error)).toBe(false);
    });

    it('returns false for cyclic causes without an abort', () => {
      const error = new Error('request failed') as Error & { cause?: unknown };
      error.cause = error;

      expect(isAbortError(error)).toBe(false);
    });
  });

  describe('isDeviceNetworkError', () => {
    it('returns true for an iOS hostname-resolution failure wrapped by the SDK', () => {
      const cause = new Error(
        'Error Domain=NSURLErrorDomain Code=-1003 "A server with the specified hostname could not be found."',
      );

      expect(isDeviceNetworkError(httpTransportFailure(cause))).toBe(true);
    });

    it('returns true for an iOS offline failure wrapped by the SDK', () => {
      const cause = new Error(
        'Error Domain=NSURLErrorDomain Code=-1009 "The Internet connection appears to be offline."',
      );

      expect(isDeviceNetworkError(httpTransportFailure(cause))).toBe(true);
    });

    it('returns true for an iOS connection-lost code without a phrase', () => {
      const cause = new Error('Error Domain=NSURLErrorDomain Code=-1005');

      expect(isDeviceNetworkError(httpTransportFailure(cause))).toBe(true);
    });

    it('returns true for a Cronet name-resolution failure wrapped by the SDK', () => {
      const cause = new Error(
        'Cronet failed: Exception in CronetUrlRequest: net::ERR_NAME_NOT_RESOLVED',
      );

      expect(isDeviceNetworkError(httpTransportFailure(cause))).toBe(true);
    });

    it('returns true for a Cronet connection-reset failure wrapped by the SDK', () => {
      const cause = new Error(
        'Cronet failed: Exception in CronetUrlRequest: net::ERR_CONNECTION_RESET',
      );

      expect(isDeviceNetworkError(httpTransportFailure(cause))).toBe(true);
    });

    it.each([
      'net::ERR_INTERNET_DISCONNECTED',
      'net::ERR_CONNECTION_CLOSED',
      'net::ERR_ADDRESS_UNREACHABLE',
    ])('returns true for the Cronet code %s', (code) => {
      expect(
        isDeviceNetworkError(
          httpTransportFailure(
            new Error(`Cronet failed: Exception in CronetUrlRequest: ${code}`),
          ),
        ),
      ).toBe(true);
    });

    it('returns true for a React Native "Network request failed" transport error', () => {
      expect(
        isDeviceNetworkError(
          httpTransportFailure(new Error('Network request failed')),
        ),
      ).toBe(true);
    });

    it('returns true for the browser Chromium fetch failure wording', () => {
      expect(isDeviceNetworkError(new TypeError('Failed to fetch'))).toBe(true);
    });

    it('returns true for the browser Firefox fetch failure wording', () => {
      expect(
        isDeviceNetworkError(
          new TypeError('NetworkError when attempting to fetch resource'),
        ),
      ).toBe(true);
    });

    it('returns true for the browser Safari fetch failure wording', () => {
      expect(isDeviceNetworkError(new TypeError('Load failed'))).toBe(true);
    });

    it('returns false for app-level "Failed to fetch ..." errors', () => {
      expect(
        isDeviceNetworkError(new Error('Failed to fetch related tags')),
      ).toBe(false);
      expect(
        isDeviceNetworkError(
          new Error('Failed to fetch dynamically imported module'),
        ),
      ).toBe(false);
    });

    it('returns true for a bare offline connectivity error', () => {
      expect(
        isDeviceNetworkError(
          new Error('The Internet connection appears to be offline.'),
        ),
      ).toBe(true);
    });

    it('returns true for an SDK HTTP timeout', () => {
      expect(
        isDeviceNetworkError(new Error('Request timed out after 10000 ms')),
      ).toBe(true);
      expect(isDeviceNetworkError(new Error('Request time out'))).toBe(true);
    });

    it.each([
      'net::ERR_TOO_MANY_REDIRECTS',
      'net::ERR_BLOCKED_BY_CLIENT',
      'net::ERR_PROXY_CERTIFICATE_INVALID',
      'net::ERR_INSECURE_RESPONSE',
      'net::ERR_BAD_SSL_CLIENT_AUTH_CERT',
    ])('returns false for the non-connectivity Cronet code %s', (code) => {
      expect(
        isDeviceNetworkError(
          httpTransportFailure(
            new Error(`Cronet failed: Exception in CronetUrlRequest: ${code}`),
          ),
        ),
      ).toBe(false);
    });

    it('returns false for a TLS certificate failure so it stays reportable', () => {
      const cause = new Error(
        'Cronet failed: Exception in CronetUrlRequest: net::ERR_CERT_AUTHORITY_INVALID',
      );

      expect(isDeviceNetworkError(httpTransportFailure(cause))).toBe(false);
    });

    it('returns false for an SSL protocol failure so it stays reportable', () => {
      const cause = new Error(
        'Cronet failed: Exception in CronetUrlRequest: net::ERR_SSL_PROTOCOL_ERROR',
      );

      expect(isDeviceNetworkError(httpTransportFailure(cause))).toBe(false);
    });

    it('returns false for an iOS certificate code so it stays reportable', () => {
      const cause = new Error(
        'Error Domain=NSURLErrorDomain Code=-1202 "The certificate for this server is invalid."',
      );

      expect(isDeviceNetworkError(httpTransportFailure(cause))).toBe(false);
    });

    it('returns false for a connectivity phrase sitting above a certificate cause', () => {
      const error = Object.assign(
        new Error('Unknown HTTP request error: connection reset by peer'),
        {
          name: 'HttpRequestError',
          cause: new Error('net::ERR_CERT_DATE_INVALID'),
        },
      );

      expect(isDeviceNetworkError(error)).toBe(false);
    });

    it('returns false for genuine Hyperliquid API errors', () => {
      expect(
        isDeviceNetworkError(
          httpTransportFailure(
            new Error('Insufficient margin available to place order'),
          ),
        ),
      ).toBe(false);
      expect(isDeviceNetworkError(new Error('500 Internal Server Error'))).toBe(
        false,
      );
      expect(
        isDeviceNetworkError(new Error('User or API wallet does not exist')),
      ).toBe(false);
    });

    it('returns false for errors that only mention failure without connectivity', () => {
      expect(
        isDeviceNetworkError(new Error('WebSocket connection failed')),
      ).toBe(false);
      expect(
        isDeviceNetworkError(new Error('Failed to fetch related tags')),
      ).toBe(false);
    });

    it('returns false for non-Error values', () => {
      expect(isDeviceNetworkError('net::ERR_NAME_NOT_RESOLVED')).toBe(false);
      expect(isDeviceNetworkError(null)).toBe(false);
      expect(isDeviceNetworkError(undefined)).toBe(false);
    });

    it('returns false for cyclic causes without connectivity', () => {
      const error = new Error('request failed') as Error & { cause?: unknown };
      error.cause = error;

      expect(isDeviceNetworkError(error)).toBe(false);
    });
  });

  describe('ensureError', () => {
    it('returns Error instance unchanged', () => {
      const error = new Error('test');

      expect(ensureError(error)).toBe(error);
    });

    it('wraps string in Error', () => {
      const result = ensureError('string error');

      expect(result).toBeInstanceOf(Error);
      expect(result.message).toBe('string error');
    });

    it('wraps undefined with context', () => {
      const result = ensureError(undefined, 'TestContext');

      expect(result).toBeInstanceOf(Error);
      expect(result.message).toContain('Unknown error');
      expect(result.message).toContain('TestContext');
    });

    it('wraps null with context', () => {
      const result = ensureError(null, 'TestContext');

      expect(result).toBeInstanceOf(Error);
      expect(result.message).toContain('Unknown error');
    });
  });

  describe('isKeyringLockedError', () => {
    it('returns true for direct KEYRING_LOCKED errors', () => {
      const error = new Error('KEYRING_LOCKED');

      expect(isKeyringLockedError(error)).toBe(true);
    });

    it('returns true for wrapped KEYRING_LOCKED causes', () => {
      const error = Object.assign(
        new Error('Failed to sign typed data with viem wallet'),
        { cause: new Error('KEYRING_LOCKED') },
      );

      expect(isKeyringLockedError(error)).toBe(true);
    });

    it('returns false for non-keyring errors with cyclic causes', () => {
      const error = new Error('Network error') as Error & { cause?: unknown };
      error.cause = error;

      expect(isKeyringLockedError(error)).toBe(false);
    });
  });

  describe('isHyperLiquidUserNotFoundError', () => {
    it('returns true for the Hyperliquid "wallet does not exist" rejection', () => {
      const error = new Error(
        'User or API Wallet 0x340ed4af8642491fe02fa28403cad1a53268e510 does not exist.',
      );

      expect(isHyperLiquidUserNotFoundError(error)).toBe(true);
    });

    it('returns true for non-Error rejections carrying the same message', () => {
      expect(
        isHyperLiquidUserNotFoundError(
          'user or API wallet 0xabc does not exist',
        ),
      ).toBe(true);
    });

    it('returns false for unrelated "does not exist" errors', () => {
      expect(
        isHyperLiquidUserNotFoundError(new Error('Asset BTC does not exist')),
      ).toBe(false);
    });
  });

  describe('isHyperLiquidMultiSigRequiredError', () => {
    it('returns true for both Hyperliquid multi-sig required spellings', () => {
      // Hyperliquid is not consistent about the hyphen across endpoints, so
      // both spellings must classify as the same benign condition.
      expect(
        isHyperLiquidMultiSigRequiredError(
          new Error('ApiRequestError: Multi-sig required'),
        ),
      ).toBe(true);
      expect(
        isHyperLiquidMultiSigRequiredError(
          new Error('ApiRequestError: Multisig required'),
        ),
      ).toBe(true);
    });

    it('returns true for non-Error rejections carrying the same message', () => {
      expect(isHyperLiquidMultiSigRequiredError('multi-sig required')).toBe(
        true,
      );
    });

    it('returns false for unrelated Hyperliquid and network errors', () => {
      expect(
        isHyperLiquidMultiSigRequiredError(new Error('Network error')),
      ).toBe(false);
      expect(
        isHyperLiquidMultiSigRequiredError(
          new Error(
            'User or API Wallet 0x340ed4af8642491fe02fa28403cad1a53268e510 does not exist.',
          ),
        ),
      ).toBe(false);
      expect(isHyperLiquidMultiSigRequiredError(undefined)).toBe(false);
    });
  });

  describe('normalizeHyperLiquidError', () => {
    it.each([
      [
        'Insufficient margin to place order',
        PERPS_ERROR_CODES.INSUFFICIENT_MARGIN,
      ],
      [
        'Reduce only order would increase position',
        PERPS_ERROR_CODES.REDUCE_ONLY_VIOLATION,
      ],
      [
        'Order could not immediately match against any resting orders',
        PERPS_ERROR_CODES.IOC_CANCEL,
      ],
      [
        'Too many requests: rate limit exceeded',
        PERPS_ERROR_CODES.RATE_LIMIT_EXCEEDED,
      ],
      [
        'Too many cumulative requests sent',
        PERPS_ERROR_CODES.RATE_LIMIT_EXCEEDED,
      ],
      [
        'Order must have minimum value of $10',
        PERPS_ERROR_CODES.ORDER_SIZE_MIN,
      ],
      [
        'Order 12: Order must have minimum value of $10',
        PERPS_ERROR_CODES.ORDER_SIZE_MIN,
      ],
      [
        'User or API Wallet 0xabc does not exist.',
        PERPS_ERROR_CODES.EXCHANGE_ACCOUNT_NOT_FOUND,
      ],
      [
        'Must deposit before performing actions. User: 0xabc',
        PERPS_ERROR_CODES.EXCHANGE_ACCOUNT_NOT_FOUND,
      ],
      ['Not enough balance', PERPS_ERROR_CODES.INSUFFICIENT_BALANCE],
      [
        'Isolated position does not have sufficient margin available to decrease leverage',
        PERPS_ERROR_CODES.ORDER_LEVERAGE_REDUCTION_FAILED,
      ],
      ['Multi-sig required', PERPS_ERROR_CODES.EXCHANGE_MULTI_SIG_REQUIRED],
      ['Multisig required', PERPS_ERROR_CODES.EXCHANGE_MULTI_SIG_REQUIRED],
      ['Invalid nonce', PERPS_ERROR_CODES.EXCHANGE_INVALID_NONCE],
      ['Request timeout', PERPS_ERROR_CODES.CONNECTION_TIMEOUT],
      ['Request timed out', PERPS_ERROR_CODES.CONNECTION_TIMEOUT],
      ['Service unavailable', PERPS_ERROR_CODES.SERVICE_UNAVAILABLE],
      ['Network error', PERPS_ERROR_CODES.NETWORK_ERROR],
      ['Fetch failed', PERPS_ERROR_CODES.NETWORK_ERROR],
      ['Connection failed', PERPS_ERROR_CODES.NETWORK_ERROR],
      ['Position would flip', PERPS_ERROR_CODES.POSITION_WOULD_FLIP],
      ['Order would flip position', PERPS_ERROR_CODES.POSITION_WOULD_FLIP],
      ['No position found', PERPS_ERROR_CODES.POSITION_NOT_FOUND],
      ['Slippage exceeded', PERPS_ERROR_CODES.SLIPPAGE_EXCEEDED],
      ['Price moved too much', PERPS_ERROR_CODES.SLIPPAGE_EXCEEDED],
      ['Order rejected', PERPS_ERROR_CODES.ORDER_REJECTED],
      ['Rejected order', PERPS_ERROR_CODES.ORDER_REJECTED],
      [
        'Builder has insufficient balance to be approved.',
        PERPS_ERROR_CODES.UNKNOWN_ERROR,
      ],
      [
        'Error placing new order during modify: Post only order would have immediately matched, bbo was 2503.1@2503.2.',
        PERPS_ERROR_CODES.ORDER_POST_ONLY_WOULD_CROSS,
      ],
      [
        'order 0: Only post-only orders allowed immediately after network upgrade',
        PERPS_ERROR_CODES.ORDER_POST_ONLY_WINDOW,
      ],
    ])('maps "%s" to %s with provider details', (message, code) => {
      const cause = new Error(message);

      const result = normalizeHyperLiquidError(cause);

      expect(result.message).toBe(code);
      expect(result.errorCode).toBe(code);
      expect(result.errorDetails).toStrictEqual({
        code,
        provider: 'hyperliquid',
      });
      expect(result.cause).toBe(cause);
    });

    it.each([
      'cancel 0: Order was never placed, already canceled, or filled. asset=4',
      'Order was never placed',
      'Order already canceled',
      'Order already cancelled',
      'Order not found',
      'TWAP not found',
      'CANCEL 0: ORDER WAS NEVER PLACED, ALREADY CANCELED, OR FILLED.',
      'ORDER_NO_LONGER_OPEN',
    ])('classifies an order no longer open: "%s"', (message) => {
      const cause = new Error(message);

      const result = normalizeHyperLiquidError(cause);

      expect(result.message).toBe('ORDER_NO_LONGER_OPEN');
      expect(result.errorCode).toBe('ORDER_NO_LONGER_OPEN');
      expect(result.errorDetails).toStrictEqual({
        code: 'ORDER_NO_LONGER_OPEN',
        provider: 'hyperliquid',
      });
      expect(result.cause).toBe(cause);
    });

    it.each([
      'Order partially filled',
      'Order could not be filled',
      'Order cancellation failed',
      'Unknown order state',
    ])('does not infer an order is gone from "%s"', (message) => {
      const result = normalizeHyperLiquidError(new Error(message));

      expect(result.errorCode).toBe(PERPS_ERROR_CODES.UNKNOWN_ERROR);
    });

    it('preserves PRICE_MOVED and its local numeric payload', () => {
      const errorDetails = {
        code: PERPS_ERROR_CODES.PRICE_MOVED,
        priceDeltaBps: 150,
        maxSlippageBps: 100,
        expectedPrice: 100,
        currentPrice: 101.5,
      };
      const error = new PerpsControllerError(
        PERPS_ERROR_CODES.PRICE_MOVED,
        'Price moved too much',
        errorDetails,
      );

      const result = normalizeHyperLiquidError(error);

      expect(result).toBe(error);
      expect(result.errorDetails).toStrictEqual(errorDetails);
    });

    it('preserves PRICE_MOVED even when it carries no details', () => {
      const error = new PerpsControllerError(
        PERPS_ERROR_CODES.PRICE_MOVED,
        PERPS_ERROR_CODES.PRICE_MOVED,
      );

      expect(normalizeHyperLiquidError(error)).toBe(error);
    });

    it('preserves a structured controller error that already has details', () => {
      const error = new PerpsControllerError(
        PERPS_ERROR_CODES.ORDER_POST_ONLY_WINDOW,
        PERPS_ERROR_CODES.ORDER_POST_ONLY_WINDOW,
        {
          code: PERPS_ERROR_CODES.ORDER_POST_ONLY_WINDOW,
          provider: 'hyperliquid',
        },
      );

      expect(normalizeHyperLiquidError(error)).toBe(error);
    });

    it('tags an untagged structured error and keeps its original cause', () => {
      const venueError = new Error(
        'Order 0: Order must have minimum value of $10',
      );
      const error = new PerpsControllerError(
        PERPS_ERROR_CODES.ORDER_SIZE_MIN,
        PERPS_ERROR_CODES.ORDER_SIZE_MIN,
        undefined,
        { cause: venueError },
      );

      const result = normalizeHyperLiquidError(error);

      expect(result).toBeInstanceOf(PerpsControllerError);
      expect(result.message).toBe(PERPS_ERROR_CODES.ORDER_SIZE_MIN);
      expect(result.errorCode).toBe(PERPS_ERROR_CODES.ORDER_SIZE_MIN);
      expect(result.errorDetails).toStrictEqual({
        code: PERPS_ERROR_CODES.ORDER_SIZE_MIN,
        provider: 'hyperliquid',
      });
      expect(result.cause).toBe(venueError);
    });

    it('uses the untagged structured error itself as the cause when it has none', () => {
      const error = new PerpsControllerError(
        PERPS_ERROR_CODES.POSITION_NOT_FOUND,
        PERPS_ERROR_CODES.POSITION_NOT_FOUND,
      );

      const result = normalizeHyperLiquidError(error);

      expect(result.errorDetails).toStrictEqual({
        code: PERPS_ERROR_CODES.POSITION_NOT_FOUND,
        provider: 'hyperliquid',
      });
      expect(result.cause).toBe(error);
    });

    it('returns a safe generic error for an unknown failure and retains the cause', () => {
      const cause = new Error(
        'Unexpected Hyperliquid response containing sensitive diagnostics',
      );

      const result = normalizeHyperLiquidError(cause);

      expect(result.message).toBe(PERPS_ERROR_CODES.UNKNOWN_ERROR);
      expect(result.message).not.toContain(cause.message);
      expect(result.errorCode).toBe(PERPS_ERROR_CODES.UNKNOWN_ERROR);
      expect(result.errorDetails).toStrictEqual({
        code: PERPS_ERROR_CODES.UNKNOWN_ERROR,
        provider: 'hyperliquid',
      });
      expect(result.cause).toBe(cause);
    });

    it.each([
      '503 Service Unavailable',
      'HTTP 503',
      'Request failed with status code: 503',
      'Hyperliquid is temporarily unavailable',
    ])('maps an explicit service outage message: "%s"', (message) => {
      expect(normalizeHyperLiquidError(new Error(message)).errorCode).toBe(
        PERPS_ERROR_CODES.SERVICE_UNAVAILABLE,
      );
    });

    it.each([
      'Invalid wallet 0xabc503def',
      'Unknown asset ID 1503',
      'Invalid limit price 503.25',
    ])(
      'does not infer a service outage from embedded digits: "%s"',
      (message) => {
        expect(normalizeHyperLiquidError(new Error(message)).errorCode).toBe(
          PERPS_ERROR_CODES.UNKNOWN_ERROR,
        );
      },
    );
  });
});
