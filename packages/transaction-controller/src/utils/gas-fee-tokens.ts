import type { Hex } from '@metamask/byte-utils';
import type { NetworkClientId } from '@metamask/network-controller';
import { rpcErrors } from '@metamask/rpc-errors';
import type {
  SentinelSimulationResponse,
  SentinelSimulationResponseTransaction,
  SentinelSimulationTransaction,
} from '@metamask/sentinel-api-service';
import { createModuleLogger } from '@metamask/utils';

import { simulateTransactions } from '../api/simulation-api.js';
import type {
  GasFeeToken,
  TransactionControllerMessenger,
  TransactionMeta,
} from '../index.js';
import { projectLogger } from '../logger.js';
import type { GetSimulationConfig } from '../types.js';
import { isNativeBalanceSufficientForGas } from './balance.js';
import { ERROR_MESSAGE_NO_UPGRADE_CONTRACT } from './batch.js';
import { ERROR_MESSGE_PUBLIC_KEY, doesChainSupportEIP7702 } from './eip7702.js';
import { getEIP7702UpgradeContractAddress } from './feature-flags.js';

const log = createModuleLogger(projectLogger, 'gas-fee-tokens');

export type GetGasFeeTokensRequest = {
  chainId: Hex;
  isEIP7702GasFeeTokensEnabled: (
    transactionMeta: TransactionMeta,
  ) => Promise<boolean>;
  getSimulationConfig?: GetSimulationConfig;
  messenger: TransactionControllerMessenger;
  publicKeyEIP7702?: Hex;
  transactionMeta: TransactionMeta;
};

/**
 * Get gas fee tokens for a transaction.
 *
 * @param request - The request object.
 * @param request.chainId - The chain ID of the transaction.
 * @param request.isEIP7702GasFeeTokensEnabled - Callback to check if EIP-7702 gas fee tokens are enabled.
 * @param request.getSimulationConfig - Optional callback to rewrite the simulation request URL.
 * @param request.messenger - The messenger instance.
 * @param request.publicKeyEIP7702 - Public key to validate EIP-7702 contract signatures.
 * @param request.transactionMeta - The transaction metadata.
 * @returns An array of gas fee tokens.
 */
export async function getGasFeeTokens({
  chainId,
  isEIP7702GasFeeTokensEnabled,
  getSimulationConfig,
  messenger,
  publicKeyEIP7702,
  transactionMeta,
}: GetGasFeeTokensRequest): Promise<{
  gasFeeSponsor?: string;
  gasFeeTokens: GasFeeToken[];
  isGasFeeSponsored: boolean;
}> {
  const { delegationAddress, txParams } = transactionMeta;
  const { authorizationList: authorizationListRequest } = txParams;
  const data = txParams.data as Hex;
  const from = txParams.from as Hex;
  const to = txParams.to as Hex;
  const value = txParams.value as Hex;

  log('Request', { chainId, txParams });

  const is7702GasFeeTokensEnabled =
    await isEIP7702GasFeeTokensEnabled(transactionMeta);

  const with7702 =
    is7702GasFeeTokensEnabled && doesChainSupportEIP7702(chainId, messenger);

  let authorizationList:
    | SentinelSimulationTransaction['authorizationList']
    | undefined = authorizationListRequest?.map((authorization) => ({
    address: authorization.address,
    from,
  }));

  if (with7702 && !delegationAddress && !authorizationList) {
    authorizationList = buildAuthorizationList({
      chainId,
      from,
      messenger,
      publicKeyEIP7702,
    });
  }

  try {
    const response = await simulateTransactions(
      messenger,
      chainId,
      {
        transactions: [
          {
            authorizationList,
            data,
            from,
            to,
            value,
          },
        ],
        suggestFees: {
          withTransfer: true,
          withFeeTransfer: true,
          with7702,
          // The EIP-7702 publish hook restricts the batch of the transaction
          // and the fee transfer with an ExactExecutionBatchEnforcer caveat.
          withExactExecutionBatchEnforcer: with7702,
          // The EIP-7702 publish hook always restricts redemption to the relay
          // signers via a RedeemerEnforcer caveat, so include it in the estimate.
          withRedeemerEnforcer: with7702,
        },
      },
      { getSimulationConfig },
    );

    log('Response', response);

    const result = parseGasFeeTokens(response);

    log('Gas fee tokens', result);

    return result;
  } catch (error) {
    log('Failed to gas fee tokens', error);
    return { gasFeeTokens: [], isGasFeeSponsored: false };
  }
}

/**
 * Check and update gas fee token selection before publishing a transaction.
 *
 * @param request - Request object.
 * @param request.messenger - The transaction controller messenger.
 * @param request.networkClientId - The network client ID.
 * @param request.fetchGasFeeTokens - Function to fetch gas fee tokens.
 * @param request.transaction - Transaction metadata.
 * @param request.updateTransaction - Function to update the transaction.
 */
export async function checkGasFeeTokenBeforePublish({
  messenger,
  networkClientId,
  fetchGasFeeTokens,
  transaction,
  updateTransaction,
}: {
  messenger: TransactionControllerMessenger;
  networkClientId: NetworkClientId;
  fetchGasFeeTokens: (transaction: TransactionMeta) => Promise<GasFeeToken[]>;
  transaction: TransactionMeta;
  updateTransaction: (
    transactionId: string,
    fn: (tx: TransactionMeta) => void,
  ) => void;
}): Promise<void> {
  const {
    excludeNativeTokenForFee,
    isGasFeeTokenIgnoredIfBalance,
    selectedGasFeeToken,
  } = transaction;

  if (
    !selectedGasFeeToken ||
    (!isGasFeeTokenIgnoredIfBalance && !excludeNativeTokenForFee)
  ) {
    return;
  }

  log('Checking gas fee token before publish', { selectedGasFeeToken });

  if (!excludeNativeTokenForFee) {
    const hasNativeBalance = await isNativeBalanceSufficientForGas(
      transaction,
      messenger,
      networkClientId,
    );

    if (hasNativeBalance) {
      log(
        'Ignoring gas fee token before publish due to sufficient native balance',
      );

      updateTransaction(transaction.id, (tx) => {
        tx.isExternalSign = false;
        tx.selectedGasFeeToken = undefined;
      });

      return;
    }
  }

  const gasFeeTokens = await fetchGasFeeTokens({
    ...transaction,
    isExternalSign: true,
  });

  const isSelectedGasFeeTokenAvailable = gasFeeTokens?.some(
    (token) =>
      token.tokenAddress.toLowerCase() === selectedGasFeeToken.toLowerCase(),
  );

  if (!isSelectedGasFeeTokenAvailable) {
    updateTransaction(transaction.id, (tx) => {
      tx.gasFeeTokens = gasFeeTokens;
      tx.isExternalSign = false;
    });

    throw new Error('Gas fee token not found and insufficient native balance');
  }

  updateTransaction(transaction.id, (tx) => {
    tx.gasFeeTokens = gasFeeTokens;
    tx.isExternalSign = true;
    tx.txParams.nonce = undefined;
  });

  log('Updated gas fee tokens before publish', gasFeeTokens);
  log('Publishing with selected gas fee token', { selectedGasFeeToken });
}

/**
 * Extract gas fee tokens from a simulation response.
 *
 * @param response - The simulation response.
 * @returns gasFeeTokens: An array of gas fee tokens. isGasFeeSponsored: Whether the transaction is sponsored. gasFeeSponsor: Who pays the gas fee if sponsored.
 */
function parseGasFeeTokens(response: SentinelSimulationResponse): {
  gasFeeSponsor?: string;
  gasFeeTokens: GasFeeToken[];
  isGasFeeSponsored: boolean;
} {
  const feeLevel = response.transactions?.[0]
    ?.fees?.[0] as Required<SentinelSimulationResponseTransaction>['fees'][0];

  const sponsorshipError = response.sponsorship?.error?.trim();

  if (sponsorshipError) {
    log('Sponsorship error', sponsorshipError);
  }

  const isGasFeeSponsored =
    Boolean(response.sponsorship?.isSponsored) && !sponsorshipError;
  const sponsor = isGasFeeSponsored ? response.sponsorship?.sponsor : undefined;

  const tokenFees = feeLevel?.tokenFees ?? [];

  return {
    ...(sponsor ? { gasFeeSponsor: sponsor } : {}),
    gasFeeTokens: tokenFees.map((tokenFee) => ({
      amount: tokenFee.balanceNeededToken,
      balance: tokenFee.currentBalanceToken,
      decimals: tokenFee.token.decimals,
      fee: tokenFee.serviceFee,
      gas: feeLevel.gas,
      gasTransfer: tokenFee.transferEstimate,
      maxFeePerGas: feeLevel.maxFeePerGas,
      maxPriorityFeePerGas: feeLevel.maxPriorityFeePerGas,
      rateWei: tokenFee.rateWei,
      recipient: tokenFee.feeRecipient,
      ...(sponsor ? { sponsor } : {}),
      symbol: tokenFee.token.symbol,
      tokenAddress: tokenFee.token.address,
    })),
    isGasFeeSponsored,
  };
}

/**
 * Generate the authorization list for the request.
 *
 * @param request - The request object.
 * @param request.chainId - The chain ID.
 * @param request.from - The sender's address.
 * @param request.messenger - The messenger instance.
 * @param request.publicKeyEIP7702 - The public key for EIP-7702.
 * @returns The authorization list.
 */
function buildAuthorizationList({
  chainId,
  from,
  messenger,
  publicKeyEIP7702,
}: {
  chainId: Hex;
  from: Hex;
  messenger: TransactionControllerMessenger;
  publicKeyEIP7702?: Hex;
}): SentinelSimulationTransaction['authorizationList'] | undefined {
  if (!publicKeyEIP7702) {
    throw rpcErrors.internal(ERROR_MESSGE_PUBLIC_KEY);
  }

  const upgradeAddress = getEIP7702UpgradeContractAddress(
    chainId,
    messenger,
    publicKeyEIP7702,
  );

  if (!upgradeAddress) {
    throw rpcErrors.internal(ERROR_MESSAGE_NO_UPGRADE_CONTRACT);
  }

  return [
    {
      address: upgradeAddress,
      from,
    },
  ];
}
