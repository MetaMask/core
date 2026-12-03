import type {
  IsAtomicBatchSupportedResult,
  IsAtomicBatchSupportedResultEntry,
  TransactionController,
} from '@metamask/transaction-controller';
import type { Hex } from '@metamask/utils';

import { KEYRING_TYPES_SUPPORTING_7702 } from '../constants.js';
import type { EIP5792Messenger, GetCapabilitiesResult } from '../types.js';
import { getAccountKeyringType } from '../utils.js';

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
  /** Function to check if relay is supported on a chain */
  isRelaySupported: (chainId: Hex) => Promise<boolean>;
  /** Function to get chains that support send bundle */
  getSendBundleSupportedChains: (
    chainIds: Hex[],
  ) => Promise<Record<string, boolean>>;
  /** Function to validate if auxiliary funds capability is supported. */
  isAuxiliaryFundsSupported: (chainId: Hex) => boolean;
  /** Function to check if gas sponsorship is supported on a chain. */
  isGasSponsorshipSupported?: (chainId: Hex) => Promise<boolean> | boolean;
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
) {
  const {
    getDismissSmartAccountSuggestionEnabled,
    getIsSmartTransaction,
    isAtomicBatchSupported,
    isRelaySupported,
    getSendBundleSupportedChains,
    isAuxiliaryFundsSupported,
    isGasSponsorshipSupported,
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

  const batchSupport = await isAtomicBatchSupported({
    address,
    chainIds: chainIdsNormalized,
  });

  let isSupportedAccount = false;

  try {
    const keyringType = getAccountKeyringType(address, messenger);
    isSupportedAccount = KEYRING_TYPES_SUPPORTING_7702.includes(keyringType);
  } catch {
    // Intentionally empty
  }

  const gaslessCapabilitiesAcc = await getGaslessCapabilities({
    batchSupport,
    chainIds: chainIdsNormalized,
    getIsSmartTransaction,
    getSendBundleSupportedChains,
    isGasSponsorshipSupported,
    isRelaySupported,
    isSupportedAccount,
    messenger,
  });

  return chainIdsNormalized.reduce<GetCapabilitiesResult>((acc, chainId) => {
    const chainBatchSupport = (batchSupport.find(
      ({ chainId: batchChainId }) => batchChainId === chainId,
    ) ?? {}) as IsAtomicBatchSupportedResultEntry & {
      isRelaySupported: boolean;
    };

    const { delegationAddress, isSupported, upgradeContractAddress } =
      chainBatchSupport;

    const isUpgradeDisabled = getDismissSmartAccountSuggestionEnabled();

    const canUpgrade =
      !isUpgradeDisabled &&
      upgradeContractAddress &&
      !delegationAddress &&
      isSupportedAccount;

    if (!isSupported && !canUpgrade) {
      return acc;
    }

    const status = isSupported ? 'supported' : 'ready';
    const hexChainId = chainId;

    if (acc[hexChainId] === undefined) {
      acc[hexChainId] = {};
    }

    acc[hexChainId].atomic = {
      status,
    };

    if (isSupportedAccount && isAuxiliaryFundsSupported(chainId)) {
      acc[hexChainId].auxiliaryFunds = {
        supported: true,
      };
    }

    return acc;
  }, gaslessCapabilitiesAcc);
}

/**
 * Determines alternate gas fees and gas sponsorship capabilities for the specified chains.
 *
 * @param options - Options bag.
 * @param options.batchSupport - Information about atomic batch support for each chain.
 * @param options.chainIds - Array of chain IDs to check.
 * @param options.getIsSmartTransaction - Function to check if a chain supports smart transactions.
 * @param options.getSendBundleSupportedChains - Function to get chains that support send bundle.
 * @param options.isGasSponsorshipSupported - Optional function to check if gas sponsorship is enabled on a chain.
 * @param options.isRelaySupported - Function to check if relay is supported on a chain.
 * @param options.isSupportedAccount - Whether the account keyring supports EIP-7702.
 * @param options.messenger - Messenger instance for controller communication.
 * @returns Promise resolving to GetCapabilitiesResult with gasless capabilities.
 */
async function getGaslessCapabilities({
  batchSupport,
  chainIds,
  getIsSmartTransaction,
  getSendBundleSupportedChains,
  isGasSponsorshipSupported,
  isRelaySupported,
  isSupportedAccount,
  messenger,
}: {
  batchSupport: IsAtomicBatchSupportedResult;
  chainIds: Hex[];
  getIsSmartTransaction: (chainId: Hex) => boolean;
  getSendBundleSupportedChains: (
    chainIds: Hex[],
  ) => Promise<Record<string, boolean>>;
  isGasSponsorshipSupported?: (chainId: Hex) => Promise<boolean> | boolean;
  isRelaySupported: (chainId: Hex) => Promise<boolean>;
  isSupportedAccount: boolean;
  messenger: EIP5792Messenger;
}): Promise<GetCapabilitiesResult> {
  const simulationEnabled = messenger.call(
    'PreferencesController:getState',
  ).useTransactionSimulations;

  const relaySupportedChains = await Promise.all(
    batchSupport
      .map(({ chainId }) => chainId)
      .map((chainId) => isRelaySupported(chainId)),
  );

  const sendBundleSupportedChains =
    await getSendBundleSupportedChains(chainIds);

  const updatedBatchSupport = batchSupport.map((support, index) => ({
    ...support,
    relaySupportedForChain: relaySupportedChains[index],
  }));

  const chainCapabilities = await Promise.all(
    chainIds.map(async (chainId) => {
      const chainBatchSupport = updatedBatchSupport.find(
        ({ chainId: batchChainId }) => batchChainId === chainId,
      );

      const isSupported = chainBatchSupport?.isSupported ?? false;
      const relaySupportedForChain =
        chainBatchSupport?.relaySupportedForChain ?? false;
      const isSmartTransaction = getIsSmartTransaction(chainId);
      const isSendBundleSupported = sendBundleSupportedChains[chainId] ?? false;

      const alternateGasFees =
        simulationEnabled &&
        ((isSmartTransaction && isSendBundleSupported) ||
          (isSupported && relaySupportedForChain));

      const gasSponsorship =
        alternateGasFees && isSupportedAccount && isGasSponsorshipSupported
          ? await isGasSponsorshipSupported(chainId)
          : false;

      return {
        alternateGasFees,
        chainId,
        gasSponsorship,
      };
    }),
  );

  return chainCapabilities.reduce<GetCapabilitiesResult>(
    (acc, { alternateGasFees, chainId, gasSponsorship }) => {
      if (!alternateGasFees) {
        return acc;
      }

      acc[chainId] = {
        alternateGasFees: { supported: true },
        ...(gasSponsorship ? { gasSponsorship: { supported: true } } : {}),
      };

      return acc;
    },
    {},
  );
}
