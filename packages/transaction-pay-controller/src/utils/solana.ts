import type { MultichainTransactionsControllerState } from '@metamask/multichain-transactions-controller';
import type { SnapId } from '@metamask/snaps-sdk';
import { HandlerType } from '@metamask/snaps-utils';
import type { Base58 } from '@metamask/transaction-controller';
import {
  createModuleLogger,
  isObject,
  KnownCaipNamespace,
  parseCaipAccountId,
  parseCaipAssetType,
} from '@metamask/utils';
import type { CaipAssetType, CaipChainId } from '@metamask/utils';
import { BigNumber } from 'bignumber.js';
import { v4 as uuid } from 'uuid';

import { projectLogger } from '../logger.js';
import type {
  QuoteRequest,
  TransactionPayControllerMessenger,
} from '../types.js';
import type { AssetAccount } from './account.js';

/** Decimals of native SOL. */
export const SOLANA_DECIMALS = 9;

const SOLANA_NATIVE_ASSET_REFERENCE = 'slip44:501';

/**
 * How long to wait for the account Snap to report a broadcast transaction
 * before deferring to the server status. The blockhash of the transaction
 * expires after about 60 to 90 seconds, so a transaction that is not reported
 * by then has expired or was reported late.
 */
export const SOLANA_CONFIRMATION_TIMEOUT_MS = 2 * 60 * 1000;

const log = createModuleLogger(projectLogger, 'solana');

/** Solana account and Snap that hold the source asset of a quote request. */
export type SolanaSource = {
  /** ID of the source `InternalAccount`, as used by Snap requests. */
  accountId: string;

  /** Base58 address of the source account, which pays the network fee. */
  address: Base58;

  /** CAIP-2 chain of the source asset. */
  scope: CaipChainId;

  /** Snap that owns the source account. */
  snapId: SnapId;
};

type SnapFee = {
  asset: { amount: string };
};

/**
 * Check if the source asset of a quote request is on Solana.
 *
 * @param request - Quote request to check.
 * @returns True if the source asset is on Solana.
 */
export function isSolanaQuoteRequest(
  request: Pick<QuoteRequest, 'sourceAssetId'>,
): boolean {
  return (
    parseCaipAssetType(request.sourceAssetId).chain.namespace ===
    KnownCaipNamespace.Solana
  );
}

/**
 * Get the CAIP-19 asset type of native SOL on a Solana chain.
 *
 * @param chainId - CAIP-2 Solana chain ID.
 * @returns CAIP-19 asset type of native SOL.
 */
export function getSolanaNativeAssetId(chainId: CaipChainId): CaipAssetType {
  return `${chainId}/${SOLANA_NATIVE_ASSET_REFERENCE}`;
}

/**
 * Check if the source asset of a Solana quote request is native SOL.
 *
 * @param request - Solana quote request.
 * @returns True if the source asset is native SOL.
 */
export function isSolanaNativeRequest(
  request: Pick<QuoteRequest, 'sourceAssetId'>,
): boolean {
  const { chainId } = parseCaipAssetType(request.sourceAssetId);

  return request.sourceAssetId === getSolanaNativeAssetId(chainId);
}

/**
 * Get the account and Snap that hold the source asset of a Solana quote
 * request.
 *
 * The account is the one whose address and scopes match the CAIP-10 source
 * account of the request, so it is the one the quote was built for.
 *
 * @param messenger - Controller messenger.
 * @param request - Solana quote request.
 * @returns The source account, its Snap, and the source chain.
 */
export function getSolanaSource(
  messenger: TransactionPayControllerMessenger,
  request: Pick<QuoteRequest, 'sourceAccountId' | 'sourceAssetId'>,
): SolanaSource {
  const { address: sourceAddress, chainId: scope } = parseCaipAccountId(
    request.sourceAccountId,
  );

  const account = Object.values(
    messenger.call('AccountsController:getState').internalAccounts.accounts,
  ).find(
    (candidate: AssetAccount) =>
      candidate.address === sourceAddress && candidate.scopes.includes(scope),
  );

  const snapId = account?.metadata.snap?.id;

  if (!account || !snapId) {
    throw new Error('Solana source account not found');
  }

  return {
    accountId: account.id,
    address: sourceAddress,
    scope,
    snapId: snapId as SnapId,
  };
}

/**
 * Compute the network fee of an unsigned transaction through the account
 * Snap, as bridge-controller does.
 *
 * @param messenger - Controller messenger.
 * @param source - Source account and Snap.
 * @param transaction - Base64 unsigned transaction.
 * @returns Total base and priority fee in lamports.
 */
export async function computeSolanaFeeRaw(
  messenger: TransactionPayControllerMessenger,
  source: SolanaSource,
  transaction: string,
): Promise<string> {
  const fees = (await messenger.call('SnapController:handleRequest', {
    handler: HandlerType.OnClientRequest,
    origin: 'metamask',
    request: {
      id: uuid(),
      jsonrpc: '2.0',
      method: 'computeFee',
      params: { accountId: source.accountId, scope: source.scope, transaction },
    },
    snapId: source.snapId,
  })) as SnapFee[];

  return fees
    .reduce((total, fee) => total.plus(fee.asset.amount), new BigNumber(0))
    .shiftedBy(SOLANA_DECIMALS)
    .toFixed(0, BigNumber.ROUND_UP);
}

/**
 * Read the rent-exempt minimum of a zero-data account through the account
 * Snap, as bridge-controller does.
 *
 * @param messenger - Controller messenger.
 * @param source - Source account and Snap.
 * @returns Rent-exempt minimum in lamports.
 */
export async function getSolanaRentReserveRaw(
  messenger: TransactionPayControllerMessenger,
  source: SolanaSource,
): Promise<string> {
  const rent = await messenger.call('SnapController:handleRequest', {
    handler: HandlerType.OnProtocolRequest,
    origin: 'metamask',
    request: {
      jsonrpc: '2.0',
      method: ' ',
      params: {
        request: {
          id: uuid(),
          jsonrpc: '2.0',
          method: 'getMinimumBalanceForRentExemption',
          params: [0, { commitment: 'confirmed' }],
        },
        scope: source.scope,
      },
    },
    snapId: source.snapId,
  });

  return new BigNumber(String(rent)).toFixed(0);
}

/**
 * Sign and broadcast an unsigned transaction through the account Snap.
 *
 * The Snap shows no confirmation of its own, so this must only be called from
 * the publish hook after the user approved the Pay confirmation.
 *
 * @param messenger - Controller messenger.
 * @param source - Source account and Snap.
 * @param transaction - Base64 unsigned transaction.
 * @returns The base58 signature of the broadcast transaction.
 */
export async function signAndSendSolanaTransaction(
  messenger: TransactionPayControllerMessenger,
  source: SolanaSource,
  transaction: string,
): Promise<Base58> {
  const response = await messenger.call('SnapController:handleRequest', {
    handler: HandlerType.OnClientRequest,
    origin: 'metamask',
    request: {
      id: uuid(),
      jsonrpc: '2.0',
      method: 'signAndSendTransaction',
      params: { accountId: source.accountId, scope: source.scope, transaction },
    },
    snapId: source.snapId,
  });

  const signature = isObject(response) ? response.transactionId : undefined;

  if (typeof signature !== 'string' || !signature) {
    throw new Error('Solana transaction signature missing');
  }

  return signature;
}

/**
 * Wait until the account Snap reports a broadcast Solana transaction as
 * confirmed or failed, through the `MultichainTransactionsController` state.
 *
 * Resolves `false` if the transaction is not reported within
 * {@link SOLANA_CONFIRMATION_TIMEOUT_MS}, so the caller can defer to the
 * server status rather than fail a transaction that may have landed.
 *
 * @param request - Wait request.
 * @param request.messenger - Controller messenger.
 * @param request.signature - Base58 signature of the transaction.
 * @param request.source - Source account that sent the transaction.
 * @returns True if the transaction is confirmed, false if it was not reported
 * in time.
 */
export async function waitForSolanaTransactionConfirmed({
  messenger,
  signature,
  source,
}: {
  messenger: TransactionPayControllerMessenger;
  signature: Base58;
  source: SolanaSource;
}): Promise<boolean> {
  const getStatus = (
    state: MultichainTransactionsControllerState,
  ): string | undefined =>
    state.nonEvmTransactions[source.accountId]?.[
      source.scope
    ]?.transactions.find((transaction) => transaction.id === signature)?.status;

  return await new Promise<boolean>((resolve, reject) => {
    const unsubscribe = (): void =>
      messenger.unsubscribe(
        'MultichainTransactionsController:stateChange',
        settle,
      );

    const timeout = setTimeout(() => {
      unsubscribe();
      log('Solana transaction not reported in time', { signature });
      resolve(false);
    }, SOLANA_CONFIRMATION_TIMEOUT_MS);

    function settle(status: string | undefined): void {
      if (status !== 'confirmed' && status !== 'failed') {
        return;
      }

      clearTimeout(timeout);
      unsubscribe();

      if (status === 'failed') {
        reject(new Error('Solana transaction failed'));
        return;
      }

      resolve(true);
    }

    messenger.subscribe(
      'MultichainTransactionsController:stateChange',
      settle,
      getStatus,
    );

    settle(
      getStatus(messenger.call('MultichainTransactionsController:getState')),
    );
  });
}
