import type { Hex } from '@metamask/utils';

import { KEYRING_TYPES_SUPPORTING_7702 } from '../../constants.js';
import type { EIP5792Messenger } from '../../types.js';
import { getAccountKeyringType } from '../../utils.js';

/**
 * Checks whether the account keyring supports EIP-7702 upgrades and gasless flows.
 *
 * @param address - The account address to check.
 * @param messenger - Messenger instance for controller communication.
 * @returns True if the account keyring supports EIP-7702, false otherwise.
 */
export function isSupportedAccount(
  address: Hex,
  messenger: EIP5792Messenger,
): boolean {
  try {
    const keyringType = getAccountKeyringType(address, messenger);
    return KEYRING_TYPES_SUPPORTING_7702.includes(keyringType);
  } catch {
    return false;
  }
}

/**
 * Checks whether alternate gas fees (and dependent gas sponsorship) are supported on a chain.
 *
 * @param options - Chain and account gating inputs.
 * @param options.isBatchSupported - Whether atomic batching is supported on the chain.
 * @param options.isRelaySupported - Whether transaction relay is supported on the chain.
 * @param options.isSendBundleSupported - Whether sendBundle is supported on the chain.
 * @param options.isSmartTransaction - Whether smart transactions are enabled on the chain.
 * @param options.simulationEnabled - Whether transaction simulations are enabled.
 * @returns True if alternate gas fees are supported on the chain.
 */
export function isAlternateGasFeesSupported({
  isBatchSupported,
  isRelaySupported,
  isSendBundleSupported,
  isSmartTransaction,
  simulationEnabled,
}: {
  isBatchSupported: boolean;
  isRelaySupported: boolean;
  isSendBundleSupported: boolean;
  isSmartTransaction: boolean;
  simulationEnabled: boolean;
}): boolean {
  return (
    simulationEnabled &&
    ((isSmartTransaction && isSendBundleSupported) ||
      (isBatchSupported && isRelaySupported))
  );
}
