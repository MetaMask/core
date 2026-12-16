import type { Hex } from '@metamask/byte-utils';

import type { CapabilityRequest } from './types.js';

/**
 * Computes the `atomic` capability per chain from batch support and upgrade eligibility.
 *
 * @param request - Shared bulk capability inputs.
 * @returns Map of supported chain IDs to their `atomic` capability.
 */
export function getAtomicCapabilities(
  request: CapabilityRequest,
): Record<Hex, { status: 'ready' | 'supported' }> {
  const { accountSupported, batchSupport, chainIds, hooks } = request;
  const isUpgradeDisabled = hooks.getDismissSmartAccountSuggestionEnabled();

  const batchSupportByChainId = new Map(
    batchSupport.map((entry) => [entry.chainId, entry]),
  );

  return chainIds.reduce<Record<Hex, { status: 'ready' | 'supported' }>>(
    (acc, chainId) => {
      const {
        delegationAddress,
        isSupported = false,
        upgradeContractAddress,
      } = batchSupportByChainId.get(chainId) ?? {};

      const canUpgrade =
        !isUpgradeDisabled &&
        Boolean(upgradeContractAddress) &&
        !delegationAddress &&
        accountSupported;

      if (isSupported || canUpgrade) {
        acc[chainId] = {
          status: isSupported ? 'supported' : 'ready',
        };
      }

      return acc;
    },
    {},
  );
}
