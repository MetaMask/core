import { PERPS_ERROR_CODES } from '../perpsErrorCodes.js';
import type { PerpsErrorCode } from '../perpsErrorCodes.js';
import { getErrorLogData } from '../utils/errorContext.js';
import { hasErrorInCauseChain } from './causeChain.js';

/**
 * The error the HyperLiquid SDK throws for any wallet signing failure. It
 * keeps the wallet's own error as `cause`.
 */
const SDK_SIGNING_ERROR_NAME = 'AbstractWalletError';

/**
 * Mobile's QR signing flow rejects the pending scan with these bare messages
 * when the user cancels the scanner or leaves the signing screen. They are a
 * user rejection only inside an SDK signing error, never on their own.
 */
const QR_CANCELLATION_PATTERN = /^(?:request|scan) cancell?ed$/iu;

/** EIP-1193 `userRejectedRequest`. */
const USER_REJECTED_RPC_CODE = 4001;

type SigningFailureCode =
  | typeof PERPS_ERROR_CODES.KEYRING_LOCKED
  | typeof PERPS_ERROR_CODES.SIGNING_HARDWARE_NOT_CONNECTED
  | typeof PERPS_ERROR_CODES.SIGNING_REJECTED
  | typeof PERPS_ERROR_CODES.SIGNING_BLIND_SIGNING_DISABLED
  | typeof PERPS_ERROR_CODES.SIGNING_ACCOUNT_UNSUPPORTED
  | typeof PERPS_ERROR_CODES.SIGNING_FAILED;

/**
 * Wallet and keyring failure wordings, most specific first. The first rule an
 * error in the cause chain matches wins.
 */
const SIGNING_FAILURE_RULES: readonly {
  pattern: RegExp;
  code: SigningFailureCode;
}[] = [
  {
    // Ledger app "Blind signing" / "Contract data" setting off (0x6a80).
    pattern: /blind sign|contract data|0x6a80/iu,
    code: PERPS_ERROR_CODES.SIGNING_BLIND_SIGNING_DISABLED,
  },
  {
    // Wallet, snap and QR cancellations, and a reject on a Ledger (0x6985).
    pattern:
      /user (?:rejected|denied|cancel(?:l?ed)?)|(?:rejected|denied|cancel(?:l?ed)?) by (?:the )?user|condition of use not satisfied|0x6985/iu,
    code: PERPS_ERROR_CODES.SIGNING_REJECTED,
  },
  {
    // Mobile's Ledger bridge before the device connects, and a disconnected,
    // locked (0x5515) or unreachable device.
    pattern:
      /transportmiddleware is not initialized|disconnected ?device|device (?:is )?(?:not connected|disconnected|locked)|locked device|0x5515|no device selected|cannot open device/iu,
    code: PERPS_ERROR_CODES.SIGNING_HARDWARE_NOT_CONNECTED,
  },
  {
    // KeyringController rejects signing while it is locked.
    pattern: /controller is locked|^KEYRING_LOCKED$/iu,
    code: PERPS_ERROR_CODES.KEYRING_LOCKED,
  },
  {
    // KeyringController: "The keyring for the current address does not
    // support the method signTypedMessage."
    pattern:
      /does not support the method|(?:keyring|account) (?:type )?(?:is )?not supported|unsupported (?:keyring|account)/iu,
    code: PERPS_ERROR_CODES.SIGNING_ACCOUNT_UNSUPPORTED,
  },
];

/**
 * Whether one error is a user rejection by its EIP-1193 code.
 *
 * @param error - One error in the cause chain.
 * @returns True for code 4001.
 */
function hasUserRejectedCode(error: Error): boolean {
  return (error as Error & { code?: unknown }).code === USER_REJECTED_RPC_CODE;
}

/**
 * Classify a wallet signing failure from its whole `cause` chain.
 *
 * The HyperLiquid SDK wraps every wallet failure in one generic error and
 * keeps the wallet's own error as `cause`. A specific cause is recognised
 * whether it arrives wrapped or on its own. An SDK signing error with no
 * recognised cause is `SIGNING_FAILED`; any other unrecognised error is not a
 * signing failure.
 *
 * @param error - The caught failure.
 * @returns The signing failure code, or undefined when the error is not a
 * recognised signing failure.
 */
export function getSigningFailureCode(
  error: unknown,
): SigningFailureCode | undefined {
  let code: SigningFailureCode | undefined;
  hasErrorInCauseChain(error, (current) => {
    code = hasUserRejectedCode(current)
      ? PERPS_ERROR_CODES.SIGNING_REJECTED
      : SIGNING_FAILURE_RULES.find(({ pattern }) =>
          pattern.test(current.message),
        )?.code;
    return code !== undefined;
  });
  if (code) {
    return code;
  }
  if (
    !hasErrorInCauseChain(
      error,
      (current) => current.name === SDK_SIGNING_ERROR_NAME,
    )
  ) {
    return undefined;
  }
  return hasErrorInCauseChain(error, (current) =>
    QR_CANCELLATION_PATTERN.test(current.message),
  )
    ? PERPS_ERROR_CODES.SIGNING_REJECTED
    : PERPS_ERROR_CODES.SIGNING_FAILED;
}

/**
 * The keyring type of the account a failed signature was requested from, as
 * the wallet service recorded it on the wallet's error when the request
 * started. The selected account may have changed since, so it is never read
 * afresh.
 *
 * @param error - The caught failure.
 * @returns The keyring type, or undefined when no error in the chain has it.
 */
export function getSigningKeyringType(error: unknown): string | undefined {
  let keyringType: string | undefined;
  hasErrorInCauseChain(error, (current) => {
    const { keyringType: recorded } = getErrorLogData(current);
    if (typeof recorded === 'string') {
      keyringType = recorded;
      return true;
    }
    return false;
  });
  return keyringType;
}

/**
 * Whether a code reports a wallet signing failure.
 *
 * @param code - A Perps error code.
 * @returns True for `KEYRING_LOCKED` and the `SIGNING_*` codes.
 */
export function isSigningFailureCode(
  code: PerpsErrorCode | undefined,
): boolean {
  return (
    code === PERPS_ERROR_CODES.KEYRING_LOCKED ||
    code === PERPS_ERROR_CODES.SIGNING_HARDWARE_NOT_CONNECTED ||
    code === PERPS_ERROR_CODES.SIGNING_REJECTED ||
    code === PERPS_ERROR_CODES.SIGNING_BLIND_SIGNING_DISABLED ||
    code === PERPS_ERROR_CODES.SIGNING_ACCOUNT_UNSUPPORTED ||
    code === PERPS_ERROR_CODES.SIGNING_FAILED
  );
}
