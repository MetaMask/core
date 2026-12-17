import type { Hex } from '@metamask/byte-utils';

import type { CapabilityRequest } from './types.js';

/**
 * Computes the `alternateGasFees` capability per chain.
 *
 * @param request - Shared bulk capability inputs.
 * @returns Map of supported chain IDs to their `alternateGasFees` capability.
 */
export async function getAlternateGasFeesCapabilities(
  request: CapabilityRequest,
): Promise<Record<Hex, { supported: true }>> {
  const { batchSupport, chainIds, hooks, simulationEnabled } = request;

  if (!simulationEnabled) {
    return {};
  }

  const {
    getIsSmartTransaction,
    getSendBundleSupportedChains,
    isRelaySupported,
  } = hooks;

  const [sendBundleSupportedChains, relaySupportedChains] = await Promise.all([
    getSendBundleSupportedChains(chainIds),
    Promise.all(batchSupport.map(({ chainId }) => isRelaySupported(chainId))),
  ]);

  const batchSupportedByChainId = new Map(
    batchSupport.map(({ chainId, isSupported }) => [chainId, isSupported]),
  );
  const relaySupportedByChainId = new Map(
    batchSupport.map(({ chainId }, index) => [
      chainId,
      relaySupportedChains[index],
    ]),
  );

  return chainIds.reduce<Record<Hex, { supported: true }>>((acc, chainId) => {
    const isBatchSupported = batchSupportedByChainId.get(chainId) ?? false;
    const isRelaySupportedForChain =
      relaySupportedByChainId.get(chainId) ?? false;
    const isSendBundleSupported = sendBundleSupportedChains[chainId] ?? false;
    const isSmartTransaction = getIsSmartTransaction(chainId);

    if (
      (isSmartTransaction && isSendBundleSupported) ||
      (isBatchSupported && isRelaySupportedForChain)
    ) {
      acc[chainId] = { supported: true };
    }

    return acc;
  }, {});
}
