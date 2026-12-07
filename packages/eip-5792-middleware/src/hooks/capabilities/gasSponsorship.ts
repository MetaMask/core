import { hexToBigInt } from '@metamask/utils';
import type { Hex } from '@metamask/utils';

import type { CapabilityRequest } from './types.js';

/**
 * Computes the `gasSponsorship` capability per chain from Sentinel network config.
 *
 * @param request - Shared bulk capability inputs.
 * @param alternateGasFees - Previously computed `alternateGasFees` capabilities per chain.
 * @returns Map of supported chain IDs to their `gasSponsorship` capability.
 */
export function getGasSponsorshipCapabilities(
  request: CapabilityRequest,
  alternateGasFees: Record<Hex, { supported: true }>,
): Record<Hex, { supported: true }> {
  const { accountSupported, chainIds, sentinelNetworks } = request;

  if (!accountSupported || !sentinelNetworks) {
    return {};
  }

  return chainIds.reduce<Record<Hex, { supported: true }>>((acc, chainId) => {
    if (!alternateGasFees[chainId]?.supported) {
      return acc;
    }

    const decimalChainId = hexToBigInt(chainId).toString(10);

    if (sentinelNetworks[decimalChainId]?.sponsorship?.enabled) {
      acc[chainId] = { supported: true };
    }

    return acc;
  }, {});
}
