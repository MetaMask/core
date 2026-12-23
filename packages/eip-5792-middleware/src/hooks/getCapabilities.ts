import type { Hex } from '@metamask/byte-utils';
import type { Json } from '@metamask/type-utils';

import type { EIP5792Messenger, GetCapabilitiesResult } from '../types.js';
import { isSupportedAccount } from '../utils.js';
import { getAlternateGasFeesCapabilities } from './capabilities/alternateGasFees.js';
import { getAtomicCapabilities } from './capabilities/atomic.js';
import { getAuxiliaryFundsCapabilities } from './capabilities/auxiliaryFunds.js';
import { getGasSponsorshipCapabilities } from './capabilities/gasSponsorship.js';
import type { CapabilityRequest } from './capabilities/types.js';

/**
 * Type definition for required controller hooks and utilities of {@link getCapabilities}
 */
export type GetCapabilitiesHooks = {
  /** Function to check if smart account suggestions are disabled */
  getDismissSmartAccountSuggestionEnabled: () => boolean;
  /** Function to check if a chain supports smart transactions */
  getIsSmartTransaction: (chainId: Hex) => boolean;
  /** Function to check if relay is supported on a chain */
  isRelaySupported: (chainId: Hex) => Promise<boolean>;
  /** Function to get chains that support send bundle */
  getSendBundleSupportedChains: (
    chainIds: Hex[],
  ) => Promise<Record<string, boolean>>;
};

type CapabilityHandler = (
  request: CapabilityRequest,
) =>
  | Promise<Record<Hex, Record<string, Json>>>
  | Record<Hex, Record<string, Json>>;

const CAPABILITY_HANDLERS: readonly [string, CapabilityHandler][] = [
  ['alternateGasFees', getAlternateGasFeesCapabilities],
  ['atomic', getAtomicCapabilities],
  ['auxiliaryFunds', getAuxiliaryFundsCapabilities],
  ['gasSponsorship', getGasSponsorshipCapabilities],
];

/**
 * Retrieves the capabilities for atomic transactions on specified chains.
 *
 * @param hooks - Object containing required controller hooks and utilities.
 * @param messenger - Messenger instance for controller communication.
 * @param address - The account address to check capabilities for.
 * @param chainIds - Array of chain IDs to check capabilities for (if undefined, checks all configured networks).
 * @returns Promise resolving to GetCapabilitiesResult mapping chain IDs to their capabilities.
 */
export async function getCapabilities(
  hooks: GetCapabilitiesHooks,
  messenger: EIP5792Messenger,
  address: Hex,
  chainIds: Hex[] | undefined,
): Promise<GetCapabilitiesResult> {
  let chainIdsNormalized = chainIds?.map(
    (chainId) => chainId.toLowerCase() as Hex,
  );

  if (!chainIdsNormalized?.length) {
    const networkConfigurations = messenger.call(
      'NetworkController:getState',
    ).networkConfigurationsByChainId;
    chainIdsNormalized = Object.keys(networkConfigurations) as Hex[];
  }

  const accountSupported = isSupportedAccount(address, messenger);
  const simulationEnabled = messenger.call(
    'PreferencesController:getState',
  ).useTransactionSimulations;

  const [batchSupport, sentinelNetworks] = await Promise.all([
    messenger.call('TransactionController:isAtomicBatchSupported', {
      address,
      chainIds: chainIdsNormalized,
    }),
    accountSupported && simulationEnabled
      ? messenger.call('SentinelApiService:getNetworks')
      : undefined,
  ]);

  const capabilities: GetCapabilitiesResult = {};
  const request: CapabilityRequest = {
    accountSupported,
    batchSupport,
    capabilities,
    chainIds: chainIdsNormalized,
    hooks,
    sentinelNetworks,
    simulationEnabled,
  };

  for (const [name, handler] of CAPABILITY_HANDLERS) {
    const result = await handler(request);

    for (const [chainId, capability] of Object.entries(result)) {
      const hexChainId = chainId as Hex;
      capabilities[hexChainId] ??= {};
      capabilities[hexChainId][name] = capability;
    }
  }

  return capabilities;
}
