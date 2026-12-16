import { ALLOWED_BRIDGE_CHAIN_IDS } from '@metamask/bridge-controller';
import type { Hex } from '@metamask/byte-utils';

import type { CapabilityRequest } from './types.js';

/**
 * Computes the `auxiliaryFunds` capability per chain for supported accounts on bridge-enabled chains.
 *
 * @param request - Shared bulk capability inputs.
 * @returns Map of supported chain IDs to their `auxiliaryFunds` capability.
 */
export function getAuxiliaryFundsCapabilities(
  request: CapabilityRequest,
): Record<Hex, { supported: true }> {
  const { accountSupported, capabilities, chainIds } = request;

  if (!accountSupported) {
    return {};
  }

  return chainIds.reduce<Record<Hex, { supported: true }>>((acc, chainId) => {
    if (
      capabilities[chainId]?.atomic &&
      (ALLOWED_BRIDGE_CHAIN_IDS as readonly Hex[]).includes(chainId)
    ) {
      acc[chainId] = { supported: true };
    }

    return acc;
  }, {});
}
