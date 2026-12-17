import { describe, expect, it } from 'vitest';

import { PERPS_ERROR_CODES } from '../../../src/perpsErrorCodes.js';
import {
  getSigningFailureCode,
  getSigningKeyringType,
  isSigningFailureCode,
} from '../../../src/services/signingErrors.js';
import { attachErrorLogData } from '../../../src/utils/errorContext.js';
import { normalizeHyperLiquidError } from '../../../src/utils/errorUtils.js';

/**
 * The error the HyperLiquid SDK throws for any wallet signing failure.
 *
 * @param cause - The wallet's error.
 * @returns The SDK error, with the wallet's error as its cause.
 */
function abstractWalletError(cause: unknown): Error {
  const error = new Error('Failed to sign the typed data using the wallet', {
    cause,
  });
  error.name = 'AbstractWalletError';
  return error;
}

describe('getSigningFailureCode', () => {
  it.each([
    [
      'Instance transportMiddleware is not initialized',
      PERPS_ERROR_CODES.SIGNING_HARDWARE_NOT_CONNECTED,
    ],
    [
      'Ledger device: Locked device (0x5515)',
      PERPS_ERROR_CODES.SIGNING_HARDWARE_NOT_CONNECTED,
    ],
    ['DisconnectedDevice', PERPS_ERROR_CODES.SIGNING_HARDWARE_NOT_CONNECTED],
    ['User rejected the request.', PERPS_ERROR_CODES.SIGNING_REJECTED],
    ['Request cancelled by user', PERPS_ERROR_CODES.SIGNING_REJECTED],
    [
      'Ledger device: Condition of use not satisfied (denied by the user?) (0x6985)',
      PERPS_ERROR_CODES.SIGNING_REJECTED,
    ],
    [
      'Ledger device: Please enable Blind signing or Contract data in the Ethereum app Settings',
      PERPS_ERROR_CODES.SIGNING_BLIND_SIGNING_DISABLED,
    ],
    [
      'Ledger device: Invalid data received (0x6a80)',
      PERPS_ERROR_CODES.SIGNING_BLIND_SIGNING_DISABLED,
    ],
    [
      'KeyringController - The operation cannot be completed while the controller is locked.',
      PERPS_ERROR_CODES.KEYRING_LOCKED,
    ],
    [PERPS_ERROR_CODES.KEYRING_LOCKED, PERPS_ERROR_CODES.KEYRING_LOCKED],
    [
      'KeyringController - The keyring for the current address does not support the method signTypedMessage.',
      PERPS_ERROR_CODES.SIGNING_ACCOUNT_UNSUPPORTED,
    ],
  ])('classifies "%s" wrapped or not as %s', (message, code) => {
    const cause = new Error(message);

    expect(getSigningFailureCode(cause)).toBe(code);
    expect(getSigningFailureCode(abstractWalletError(cause))).toBe(code);
  });

  it('classifies an EIP-1193 user rejection by its code', () => {
    const cause = Object.assign(new Error('Request rejected'), { code: 4001 });

    expect(getSigningFailureCode(cause)).toBe(
      PERPS_ERROR_CODES.SIGNING_REJECTED,
    );
    expect(getSigningFailureCode(abstractWalletError(cause))).toBe(
      PERPS_ERROR_CODES.SIGNING_REJECTED,
    );
  });

  it('reads a cause nested below another wrapper', () => {
    const cause = new Error('Instance transportMiddleware is not initialized');
    const bridgeError = new Error('Ledger bridge failed', { cause });

    expect(getSigningFailureCode(abstractWalletError(bridgeError))).toBe(
      PERPS_ERROR_CODES.SIGNING_HARDWARE_NOT_CONNECTED,
    );
  });

  it('reports an unrecognised cause the SDK wrapped as SIGNING_FAILED', () => {
    expect(
      getSigningFailureCode(abstractWalletError(new Error('odd failure'))),
    ).toBe(PERPS_ERROR_CODES.SIGNING_FAILED);
    expect(getSigningFailureCode(abstractWalletError('not an error'))).toBe(
      PERPS_ERROR_CODES.SIGNING_FAILED,
    );
  });

  it.each([
    'odd failure',
    'Failed to sign the typed data using the wallet',
    'Order rejected',
    'User or API Wallet 0x1234 does not exist.',
    'Insufficient margin',
  ])('does not classify "%s" outside an SDK signing error', (message) => {
    expect(getSigningFailureCode(new Error(message))).toBeUndefined();
  });

  it.each(['Request cancelled', 'Scan canceled', 'Scan cancelled'])(
    'classifies a QR signature cancelled with "%s" inside an SDK signing error as SIGNING_REJECTED',
    (message) => {
      expect(
        getSigningFailureCode(abstractWalletError(new Error(message))),
      ).toBe(PERPS_ERROR_CODES.SIGNING_REJECTED);
    },
  );

  it.each(['Request cancelled', 'Scan canceled'])(
    'does not classify "%s" outside an SDK signing error',
    (message) => {
      expect(getSigningFailureCode(new Error(message))).toBeUndefined();
    },
  );

  it('does not read a venue cancellation inside an SDK signing error as a user rejection', () => {
    expect(
      getSigningFailureCode(
        abstractWalletError(
          new Error('Order was never placed, already canceled, or filled.'),
        ),
      ),
    ).toBe(PERPS_ERROR_CODES.SIGNING_FAILED);
  });

  it('does not classify a value that is not an error', () => {
    expect(getSigningFailureCode('User rejected the request.')).toBeUndefined();
    expect(getSigningFailureCode(undefined)).toBeUndefined();
  });
});

describe('getSigningKeyringType', () => {
  it('reads the keyring recorded on the wallet error below the SDK error', () => {
    const walletError = attachErrorLogData(new Error('Scan canceled'), {
      keyringType: 'QR Hardware Wallet Device',
    });

    expect(getSigningKeyringType(abstractWalletError(walletError))).toBe(
      'QR Hardware Wallet Device',
    );
  });

  it('reads nothing when no error in the chain recorded a keyring', () => {
    expect(
      getSigningKeyringType(abstractWalletError(new Error('Scan canceled'))),
    ).toBeUndefined();
    expect(getSigningKeyringType('not an error')).toBeUndefined();
  });
});

describe('isSigningFailureCode', () => {
  it.each([
    PERPS_ERROR_CODES.KEYRING_LOCKED,
    PERPS_ERROR_CODES.SIGNING_HARDWARE_NOT_CONNECTED,
    PERPS_ERROR_CODES.SIGNING_REJECTED,
    PERPS_ERROR_CODES.SIGNING_BLIND_SIGNING_DISABLED,
    PERPS_ERROR_CODES.SIGNING_ACCOUNT_UNSUPPORTED,
    PERPS_ERROR_CODES.SIGNING_FAILED,
  ])('is true for %s', (code) => {
    expect(isSigningFailureCode(code)).toBe(true);
  });

  it.each([
    PERPS_ERROR_CODES.UNKNOWN_ERROR,
    PERPS_ERROR_CODES.ORDER_REJECTED,
    undefined,
  ])('is false for %s', (code) => {
    expect(isSigningFailureCode(code)).toBe(false);
  });
});

describe('normalizeHyperLiquidError with a wallet signing failure', () => {
  it('names the wallet cause and keeps the SDK error as cause', () => {
    const sdkError = abstractWalletError(
      new Error('Instance transportMiddleware is not initialized'),
    );

    const normalized = normalizeHyperLiquidError(sdkError);

    expect(normalized.message).toBe(
      PERPS_ERROR_CODES.SIGNING_HARDWARE_NOT_CONNECTED,
    );
    expect(normalized.errorDetails).toStrictEqual({
      code: PERPS_ERROR_CODES.SIGNING_HARDWARE_NOT_CONNECTED,
      provider: 'hyperliquid',
    });
    expect(normalized.cause).toBe(sdkError);
  });

  it('keeps a local write refusal thrown while signing ahead of the signing code', () => {
    const sdkError = abstractWalletError(
      new Error(PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE),
    );

    expect(normalizeHyperLiquidError(sdkError).errorCode).toBe(
      PERPS_ERROR_CODES.PROVIDER_LIFECYCLE_STALE,
    );
  });

  it('keeps exchange rejections on their existing codes', () => {
    expect(
      normalizeHyperLiquidError(new Error('Order rejected')).errorCode,
    ).toBe(PERPS_ERROR_CODES.ORDER_REJECTED);
    expect(normalizeHyperLiquidError(new Error('odd failure')).errorCode).toBe(
      PERPS_ERROR_CODES.UNKNOWN_ERROR,
    );
  });
});
