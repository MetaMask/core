import type { TransactionController } from '@metamask/transaction-controller';
import type { Hex, Json } from '@metamask/utils';

import type { EIP5792Messenger, GetCapabilitiesResult } from '../types.js';
import { isSupportedAccount } from '../utils.js';
import { getAlternateGasFeesCapabilities } from './capabilities/alternateGasFees.js';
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
  /** Function to check if atomic batching is supported */
  isAtomicBatchSupported: TransactionController['isAtomicBatchSupported'];
  /**
   * Function to check if relay is supported on a chain.
   *
   * @deprecated Use `SentinelApiService:getNetworks` via the messenger instead.
   */
  isRelaySupported: (chainId: Hex) => Promise<boolean>;
  /** Function to get chains that support send bundle */
  getSendBundleSupportedChains: (
    chainIds: Hex[],
  ) => Promise<Record<string, boolean>>;
  /** Function to validate if auxiliary funds capability is supported. */
  isAuxiliaryFundsSupported: (chainId: Hex) => boolean;
};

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
  const {
    getDismissSmartAccountSuggestionEnabled,
    isAtomicBatchSupported,
    isAuxiliaryFundsSupported,
  } = hooks;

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
  const isUpgradeDisabled = getDismissSmartAccountSuggestionEnabled();

  const [batchSupport, sentinelNetworks] = await Promise.all([
    isAtomicBatchSupported({
      address,
      chainIds: chainIdsNormalized,
    }),
    accountSupported && simulationEnabled
      ? messenger.call('SentinelApiService:getNetworks')
      : undefined,
  ]);

  const batchSupportByChainId = new Map(
    batchSupport.map((entry) => [entry.chainId, entry]),
  );

  const request: CapabilityRequest = {
    accountSupported,
    batchSupport,
    chainIds: chainIdsNormalized,
    hooks,
    sentinelNetworks,
    simulationEnabled,
  };

  const alternateGasFeesCapabilities =
    await getAlternateGasFeesCapabilities(request);
  const gasSponsorshipCapabilities = getGasSponsorshipCapabilities(
    request,
    alternateGasFeesCapabilities,
  );

  return chainIdsNormalized.reduce<GetCapabilitiesResult>((acc, chainId) => {
    const chainBatchSupport = batchSupportByChainId.get(chainId);
    const {
      delegationAddress,
      isSupported = false,
      upgradeContractAddress,
    } = chainBatchSupport ?? {};

    const alternateGasFees = alternateGasFeesCapabilities[chainId];
    const gasSponsorship = gasSponsorshipCapabilities[chainId];

    const canUpgrade =
      !isUpgradeDisabled &&
      Boolean(upgradeContractAddress) &&
      !delegationAddress &&
      accountSupported;

    const atomicSupported = isSupported || canUpgrade;

    if (!alternateGasFees && !atomicSupported) {
      return acc;
    }

    const chainCapabilities: Record<string, Json> = {};

    if (alternateGasFees) {
      chainCapabilities.alternateGasFees = alternateGasFees;
    }

    if (atomicSupported) {
      chainCapabilities.atomic = {
        status: isSupported ? 'supported' : 'ready',
      };

      if (accountSupported && isAuxiliaryFundsSupported(chainId)) {
        chainCapabilities.auxiliaryFunds = {
          supported: true,
        };
      }
    }

    if (gasSponsorship) {
      chainCapabilities.gasSponsorship = gasSponsorship;
    }

    acc[chainId] = chainCapabilities;

    return acc;
  }, {});
}
