import { hexToBigInt } from '@metamask/byte-utils';
import type { Hex } from '@metamask/byte-utils';

import type { CapabilityRequest } from './types.js';

/**
 * Computes the `gasSponsorship` capability per chain from Sentinel network config.
 *
 * @param request - Shared bulk capability inputs.
 * @returns Map of supported chain IDs to their `gasSponsorship` capability.
 */
export function getGasSponsorshipCapabilities(
  request: CapabilityRequest,
): Record<Hex, { supported: true }> {
  const { accountSupported, capabilities, chainIds, sentinelNetworks } =
    request;

  if (!accountSupported || !sentinelNetworks) {
    return {};
  }

  return chainIds.reduce<Record<Hex, { supported: true }>>((acc, chainId) => {
    if (!capabilities[chainId]?.alternateGasFees) {
      return acc;
    }

    const decimalChainId = hexToBigInt(chainId).toString(10);

    if (sentinelNetworks[decimalChainId]?.sponsorship?.enabled) {
      acc[chainId] = { supported: true };
    }

    return acc;
  }, {});
}
