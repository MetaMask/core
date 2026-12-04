import type { SentinelNetworkRegistry } from '@metamask/sentinel-api-service';
import { hexToBigInt } from '@metamask/utils';
import type { Hex } from '@metamask/utils';

import type { EIP5792Messenger } from '../../types.js';

/**
 * Fetches the Sentinel network registry when the account and preferences allow gas sponsorship.
 *
 * @param options - Options bag.
 * @param options.accountSupported - Whether the account keyring supports EIP-7702.
 * @param options.messenger - Messenger instance for Sentinel API queries.
 * @param options.simulationEnabled - Whether transaction simulations are enabled.
 * @returns The Sentinel network registry, or undefined when sponsorship cannot apply.
 */
export async function getSentinelNetworksForSponsorship({
  accountSupported,
  messenger,
  simulationEnabled,
}: {
  accountSupported: boolean;
  messenger: EIP5792Messenger;
  simulationEnabled: boolean;
}): Promise<SentinelNetworkRegistry | undefined> {
  if (!accountSupported || !simulationEnabled) {
    return undefined;
  }

  return await messenger.call('SentinelApiService:getNetworks');
}

/**
 * Returns the `gasSponsorship` capability entry for a chain, or `undefined` if unsupported.
 *
 * @param options - Options bag.
 * @param options.accountSupported - Whether the account keyring supports EIP-7702.
 * @param options.alternateGasFeesSupported - Whether alternate gas fees are supported on the chain.
 * @param options.chainId - The hex chain ID to check.
 * @param options.sentinelNetworks - The Sentinel network registry, if fetched.
 * @returns The `gasSponsorship` capability object, or `undefined`.
 */
export function getGasSponsorshipCapability({
  accountSupported,
  alternateGasFeesSupported,
  chainId,
  sentinelNetworks,
}: {
  accountSupported: boolean;
  alternateGasFeesSupported: boolean;
  chainId: Hex;
  sentinelNetworks: SentinelNetworkRegistry | undefined;
}): { supported: true } | undefined {
  if (!accountSupported || !alternateGasFeesSupported) {
    return undefined;
  }

  const decimalChainId = hexToBigInt(chainId).toString(10);

  return sentinelNetworks?.[decimalChainId]?.sponsorship?.enabled
    ? { supported: true }
    : undefined;
}
