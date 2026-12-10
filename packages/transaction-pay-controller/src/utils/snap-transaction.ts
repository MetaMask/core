import type { MultichainTransactionsControllerState } from '@metamask/multichain-transactions-controller';
import type { SnapId } from '@metamask/snaps-sdk';
import { HandlerType } from '@metamask/snaps-utils';
import {
  createModuleLogger,
  isObject,
  KnownCaipNamespace,
  parseCaipAccountId,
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
import { getAssetInfo, getEvmAsset, isPerpsBalanceAsset } from './token.js';

/**
 * How long to wait for the account Snap to report a broadcast transaction
 * before deferring to the server status. A Solana blockhash expires after
 * about 60 to 90 seconds, so a transaction that is not reported by then has
 * expired or was reported late.
 */
export const SNAP_CONFIRMATION_TIMEOUT_MS = 2 * 60 * 1000;

const log = createModuleLogger(projectLogger, 'snap-transaction');

/** Non-EVM account and Snap that hold the source asset of a quote request. */
export type SnapSource = {
  /** ID of the source `InternalAccount`, as used by Snap requests. */
  accountId: string;

  /** Address of the source account, which pays the network fee. */
  address: string;

  /** CAIP-2 chain of the source asset. */
  scope: CaipChainId;

  /** Snap that owns the source account. */
  snapId: SnapId;
};

/** Network fee of an unsigned transaction, in the native asset. */
export type SnapFee = {
  /** CAIP-19 native asset that pays the fee. */
  assetId: CaipAssetType;

  /** Total fee in atomic units of the native asset. */
  raw: string;
};

type SnapFeeResponse = {
  asset: { amount: string; type: CaipAssetType };
}[];

/**
 * Check if the source asset of a quote request is on a non-EVM chain, so it is
 * signed and broadcast by the account Snap rather than `TransactionController`.
 * A perps balance, such as the Lighter balance, is not on a chain and is not
 * a Snap source.
 *
 * @param request - Quote request to check.
 * @returns True if the source asset is on a non-EVM chain.
 */
export function isSnapQuoteRequest(
  request: Pick<QuoteRequest, 'sourceAssetId'>,
): boolean {
  return (
    !getEvmAsset(request.sourceAssetId) &&
    !isPerpsBalanceAsset(request.sourceAssetId)
  );
}

/**
 * Get the account and Snap that hold the source asset of a non-EVM quote
 * request.
 *
 * The account is the one whose address and scopes match the CAIP-10 source
 * account of the request, so it is the one the quote was built for.
 *
 * @param messenger - Controller messenger.
 * @param request - Non-EVM quote request.
 * @returns The source account, its Snap, and the source chain.
 */
export function getSnapSource(
  messenger: TransactionPayControllerMessenger,
  request: Pick<QuoteRequest, 'sourceAccountId'>,
): SnapSource {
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
    throw new Error('Snap source account not found');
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
 * Snap `computeFee` client request, as bridge-controller does.
 *
 * @param messenger - Controller messenger.
 * @param source - Source account and Snap.
 * @param transaction - Unsigned transaction, as encoded for the Snap.
 * @returns The native asset and the total fee in its atomic units.
 */
export async function computeSnapFee(
  messenger: TransactionPayControllerMessenger,
  source: SnapSource,
  transaction: string,
): Promise<SnapFee> {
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
  })) as SnapFeeResponse;

  const assetId = fees[0]?.asset.type;
  const decimals = assetId ? getAssetInfo(messenger, assetId)?.decimals : 0;

  if (!assetId || decimals === undefined) {
    throw new Error('Snap fee asset not found');
  }

  const raw = fees
    .reduce((total, fee) => total.plus(fee.asset.amount), new BigNumber(0))
    .shiftedBy(decimals)
    .toFixed(0, BigNumber.ROUND_UP);

  return { assetId, raw };
}

/**
 * Get the native balance the source account must keep after paying, such as
 * the Solana rent-exempt minimum of a zero-data account, read through the
 * account Snap as bridge-controller does.
 *
 * @param messenger - Controller messenger.
 * @param source - Source account and Snap.
 * @returns The reserve in atomic units of the native asset.
 */
export async function getSnapReserveRaw(
  messenger: TransactionPayControllerMessenger,
  source: SnapSource,
): Promise<string> {
  if (!source.scope.startsWith(`${KnownCaipNamespace.Solana}:`)) {
    return '0';
  }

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
 * Sign and broadcast an unsigned transaction through the account Snap
 * `signAndSendTransaction` client request.
 *
 * The Snap shows no confirmation of its own, so this must only be called from
 * the publish hook after the user approved the Pay confirmation.
 *
 * @param messenger - Controller messenger.
 * @param source - Source account and Snap.
 * @param transaction - Unsigned transaction, as encoded for the Snap.
 * @returns The ID of the broadcast transaction, such as a Solana signature.
 */
export async function signAndSendSnapTransaction(
  messenger: TransactionPayControllerMessenger,
  source: SnapSource,
  transaction: string,
): Promise<string> {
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

  const transactionId = isObject(response) ? response.transactionId : undefined;

  if (typeof transactionId !== 'string' || !transactionId) {
    throw new Error('Snap transaction ID missing');
  }

  return transactionId;
}

/**
 * Wait until the account Snap reports a broadcast transaction as confirmed or
 * failed, through the `MultichainTransactionsController` state.
 *
 * Resolves `false` if the transaction is not reported within
 * {@link SNAP_CONFIRMATION_TIMEOUT_MS}, so the caller can defer to the server
 * status rather than fail a transaction that may have landed.
 *
 * @param request - Wait request.
 * @param request.messenger - Controller messenger.
 * @param request.source - Source account that sent the transaction.
 * @param request.transactionId - ID of the broadcast transaction.
 * @returns True if the transaction is confirmed, false if it was not reported
 * in time.
 */
export async function waitForSnapTransactionConfirmed({
  messenger,
  source,
  transactionId,
}: {
  messenger: TransactionPayControllerMessenger;
  source: SnapSource;
  transactionId: string;
}): Promise<boolean> {
  const getStatus = (
    state: MultichainTransactionsControllerState,
  ): string | undefined =>
    state.nonEvmTransactions[source.accountId]?.[
      source.scope
    ]?.transactions.find((transaction) => transaction.id === transactionId)
      ?.status;

  return await new Promise<boolean>((resolve, reject) => {
    const unsubscribe = (): void =>
      messenger.unsubscribe(
        'MultichainTransactionsController:stateChange',
        settle,
      );

    const timeout = setTimeout(() => {
      unsubscribe();
      log('Snap transaction not reported in time', { transactionId });
      resolve(false);
    }, SNAP_CONFIRMATION_TIMEOUT_MS);

    function settle(status: string | undefined): void {
      if (status !== 'confirmed' && status !== 'failed') {
        return;
      }

      clearTimeout(timeout);
      unsubscribe();

      if (status === 'failed') {
        reject(new Error('Snap transaction failed'));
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
