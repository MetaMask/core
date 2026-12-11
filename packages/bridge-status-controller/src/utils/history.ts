import {
  StatusTypes,
  isCrossChain,
  isNonEvmChainId,
  isTronChainId,
  isXrplChainId,
} from '@metamask/bridge-controller';
import type {
  ChainId,
  DeepPartial,
  QuoteResponseV1,
} from '@metamask/bridge-controller';
import type { TransactionMeta } from '@metamask/transaction-controller';
import {
  generateBatchId,
  TransactionStatus,
} from '@metamask/transaction-controller';

import type {
  BridgeHistoryItem,
  BridgeStatusControllerMessenger,
  BridgeStatusControllerState,
  NextAction,
  StartPollingForBridgeTxStatusArgs,
} from '../types.js';
import { Operation } from '../types.js';
import { getMaxPendingHistoryItemAgeMs } from './feature-flags.js';
import { isApprovalTx, isAtomic7702BatchTx } from './transaction.js';

const TRANSACTION_STATUS_TO_STATUS_TYPES: Partial<
  Record<TransactionStatus, StatusTypes>
> = {
  [TransactionStatus.failed]: StatusTypes.FAILED,
  [TransactionStatus.submitted]: StatusTypes.PENDING,
  [TransactionStatus.confirmed]: StatusTypes.COMPLETE,
};

const mergeHistoryItems = (
  oldHistoryItem: BridgeHistoryItem,
  historyItemOverrides?: Partial<
    Pick<
      BridgeHistoryItem,
      | 'approvalTxId'
      | 'quoteIds'
      | 'quote'
      | 'txMetaId'
      | 'actionId'
      | 'orderId'
      | 'batchId'
      | 'depositTxMeta'
      | 'originalTransactionId'
      | 'next'
      | 'withdrawTxMeta'
    > & {
      status?: DeepPartial<BridgeHistoryItem['status']>;
    }
  >,
): Partial<BridgeHistoryItem> => {
  return {
    ...oldHistoryItem,
    txMetaId: historyItemOverrides?.txMetaId ?? oldHistoryItem.txMetaId,
    originalTransactionId:
      oldHistoryItem.originalTransactionId ?? historyItemOverrides?.txMetaId,
    actionId: historyItemOverrides?.actionId ?? oldHistoryItem.actionId,
    ...(historyItemOverrides?.orderId && {
      orderId: historyItemOverrides.orderId,
    }),
    approvalTxId:
      historyItemOverrides?.approvalTxId ?? oldHistoryItem.approvalTxId,
    batchId: historyItemOverrides?.batchId ?? oldHistoryItem.batchId,
    status: {
      ...oldHistoryItem.status,
      srcChain: {
        ...oldHistoryItem.status.srcChain,
        txHash:
          historyItemOverrides?.status?.srcChain?.txHash ??
          oldHistoryItem.status.srcChain?.txHash,
      },
      status:
        historyItemOverrides?.status?.status ?? oldHistoryItem.status?.status,
    },
    ...(historyItemOverrides?.quote && { quote: historyItemOverrides.quote }),
    ...(historyItemOverrides?.quoteIds && {
      quoteIds: historyItemOverrides.quoteIds,
    }),
    ...(historyItemOverrides?.next && { next: historyItemOverrides.next }),
    ...(historyItemOverrides?.depositTxMeta && {
      depositTxMeta: {
        ...(oldHistoryItem.depositTxMeta && {
          ...oldHistoryItem.depositTxMeta,
        }),
        ...historyItemOverrides.depositTxMeta,
      },
    }),
    ...(historyItemOverrides?.withdrawTxMeta && {
      withdrawTxMeta: {
        ...(oldHistoryItem.withdrawTxMeta && {
          ...oldHistoryItem.withdrawTxMeta,
        }),
        ...historyItemOverrides.withdrawTxMeta,
      },
    }),
  };
};

export const rekeyHistoryItemInState = (
  state: BridgeStatusControllerState,
  oldKey: string,
  newKey: string,
  historyItemOverrides?: Parameters<typeof mergeHistoryItems>[1],
): boolean => {
  const historyItem = state.txHistory[oldKey];
  if (!historyItem) {
    return false;
  }

  state.txHistory[newKey] = {
    ...historyItem,
    ...mergeHistoryItems(historyItem, historyItemOverrides),
  };
  delete state.txHistory[oldKey];
  return true;
};

/**
 * Merges overrides into an existing history item in place.
 * @param state - The bridge status controller state
 * @param options - The options for updating the history item
 * @param options.historyKey - The key of the history item to update
 * @param options.historyItemOverrides - The overrides to merge into the history item
 */
export const updateHistoryItemInState = (
  state: BridgeStatusControllerState,
  {
    historyKey,
    historyItemOverrides,
  }: {
    historyKey?: string;
    historyItemOverrides?: {
      status?: StatusTypes;
      txHash?: string;
    } & Partial<
      Pick<
        BridgeHistoryItem,
        | 'attempts'
        | 'completionTime'
        | 'depositTxMeta'
        | 'next'
        | 'quote'
        | 'batchId'
        | 'actionId'
        | 'orderId'
        | 'txMetaId'
        | 'approvalTxId'
        | 'originalTransactionId'
        | 'withdrawTxMeta'
      >
    >;
  },
): void => {
  if (!historyKey || !historyItemOverrides) {
    return;
  }

  const historyItem = state.txHistory[historyKey];
  const {
    status,
    txHash,
    attempts,
    completionTime,
    depositTxMeta,
    next,
    quote,
    batchId,
    actionId,
    orderId,
    txMetaId,
    approvalTxId,
    originalTransactionId,
    withdrawTxMeta,
  } = historyItemOverrides;

  if (status) {
    historyItem.status.status = status;
  }
  if (txHash) {
    historyItem.status.srcChain.txHash = txHash;
  }
  if (attempts) {
    historyItem.attempts = attempts;
  }
  if (completionTime) {
    historyItem.completionTime = completionTime;
  }
  if (depositTxMeta) {
    historyItem.depositTxMeta = {
      ...historyItem.depositTxMeta,
      ...depositTxMeta,
    };
  }
  if (withdrawTxMeta) {
    historyItem.withdrawTxMeta = {
      ...historyItem.withdrawTxMeta,
      ...withdrawTxMeta,
    };
  }
  if (next) {
    historyItem.next = next;
  }
  if (quote) {
    historyItem.quote = quote;
  }
  if (batchId) {
    historyItem.batchId = batchId;
  }
  if (actionId) {
    historyItem.actionId = actionId;
  }
  if (orderId) {
    historyItem.orderId = orderId;
  }
  if (txMetaId) {
    historyItem.txMetaId = txMetaId;
  }
  if (approvalTxId) {
    historyItem.approvalTxId = approvalTxId;
  }
  if (originalTransactionId) {
    historyItem.originalTransactionId = originalTransactionId;
  }
};

/*
 * Generates a new batchId and adds it to history
 * so the upcoming action can't be executed again.
 *
 * @param state - Draft or mutable controller state to write to
 * @param historyKey - The key of the history item to lock
 * @param historyItem - Snapshot to read from. Pass `this.state.txHistory[key]` so
 * returned quote/next are not immer drafts.
 * @returns The shifted next actions, new batchId, and rebuilt quoteResponse
 */
export const lockHistoryItem = (
  state: BridgeStatusControllerState,
  historyKey: string,
  historyItem: BridgeHistoryItem = state.txHistory[historyKey],
): {
  operation: NextAction['operation'];
  batchId: `0x${string}`;
  next: NextAction[];
  quoteResponse: QuoteResponseV1;
} => {
  if (historyItem.status.isExpectedToken === false) {
    throw new Error(
      `Incorrect token received from bridge tx, skipping next action: ${historyKey}`,
    );
  }

  const { depositTxMeta } = historyItem;
  const [pending, ...next] = historyItem.next ?? [];

  if (
    !pending ||
    depositTxMeta?.batchId ||
    (historyItem.batchId && pending.operation === Operation.SWAP)
  ) {
    throw new Error(
      `${historyItem.batchId ? 'Swap' : 'Deposit'} has already started, skipping`,
    );
  }

  const batchId = generateBatchId();

  updateHistoryItemInState(state, {
    historyKey,
    historyItemOverrides: {
      ...(pending.operation === Operation.DEPOSIT && {
        depositTxMeta: {
          batchId,
        },
      }),
      ...(pending.operation === Operation.SWAP && {
        batchId,
      }),
    },
  });

  return {
    operation: pending.operation,
    batchId,
    next,
    quoteResponse: { quote: historyItem.quote, ...pending.partialQuote },
  };
};

export const isBatchSellHistoryItem = (
  historyItem: BridgeHistoryItem,
): boolean => Boolean(historyItem?.batchSellData);

/**
 * Returns the history entry that matches the txMeta by id, actionId, batchId, or txHash
 *
 * @param params - The parameters for the function
 * @param params.txHistory - The transaction history
 * @param params.txMeta - The transaction meta
 * @returns The history entry that matches the txMeta
 */
export const getMatchingHistoryEntryForTxMeta = ({
  txHistory,
  txMeta,
}: {
  txHistory: BridgeStatusControllerState['txHistory'];
  txMeta: TransactionMeta;
}): [string, BridgeHistoryItem] | undefined => {
  const historyEntries = Object.entries(txHistory);

  return historyEntries.find(([key, historyItem]) => {
    const {
      txMetaId,
      actionId,
      batchId,
      status: {
        srcChain: { txHash },
      },
    } = historyItem;

    const isInitialBatchTx =
      (Boolean(batchId) && batchId === txMeta.batchId) ||
      key === txMeta.batchId;

    const isTxMetaIdMatch = txMetaId === txMeta.id || key === txMeta.id;

    if (isBatchSellHistoryItem(historyItem)) {
      if (isAtomic7702BatchTx(txMeta)) {
        return isInitialBatchTx || isTxMetaIdMatch;
      }
      // STX batch-sell
      const isInitialBatchSellStxTrade =
        isInitialBatchTx && !txMetaId && !actionId;
      return !isInitialBatchSellStxTrade && isTxMetaIdMatch;
    }

    // Exclude approval transactions when matching by actionId to prevent
    // premature quote event publishing
    const isInitialRegularTx =
      Boolean(actionId) &&
      key === txMeta.actionId &&
      !(txMeta.type && isApprovalTx(txMeta.type));

    const isTxHashMatch = txHash
      ? txHash.toLowerCase() === txMeta.hash?.toLowerCase()
      : false;

    return [
      isInitialBatchTx,
      isInitialRegularTx,
      isTxMetaIdMatch,
      isTxHashMatch,
    ].some(Boolean);
  });
};

/**
 * Returns the history entry whose approvalTxId matches the approval transaction
 *
 * @param params - The parameters for the function
 * @param params.txHistory - The transaction history
 * @param params.txMeta - The transaction meta
 * @returns The history entry that matches the txMeta
 */
export const getMatchingHistoryEntryForApprovalTxMeta = ({
  txHistory,
  txMeta,
}: {
  txHistory: BridgeStatusControllerState['txHistory'];
  txMeta: TransactionMeta;
}): [string, BridgeHistoryItem] | undefined => {
  const historyEntries = Object.entries(txHistory);

  return historyEntries.find(([key, value]) => {
    if (value.approvalTxId && value.approvalTxId === txMeta.id) {
      return true;
    }

    // approvalTxId is written only after the approval hash resolves
    // until then the pre-submit actionId maps to the approval
    return (
      Boolean(txMeta.actionId) &&
      Boolean(value.actionId) &&
      key === txMeta.actionId &&
      Boolean(txMeta.type && isApprovalTx(txMeta.type))
    );
  });
};

/**
 * Returns the history entry whose depositTxMeta matches the txMeta's batchId
 *
 * @param params - The parameters for the function
 * @param params.txHistory - The transaction history
 * @param params.txMeta - The transaction meta
 * @returns The history entry that matches the txMeta
 */
export const getMatchingHistoryEntryForDepositTxMeta = ({
  txHistory,
  txMeta,
}: {
  txHistory: BridgeStatusControllerState['txHistory'];
  txMeta: TransactionMeta;
}): [string, BridgeHistoryItem] | undefined => {
  const historyEntries = Object.entries(txHistory);

  return historyEntries.find(([_, value]) => {
    if (
      value.depositTxMeta?.batchId &&
      value.depositTxMeta.batchId === txMeta.batchId
    ) {
      return true;
    }
    return false;
  });
};

/**
 * Returns the history entry whose withdrawTxMeta matches the txMeta's batchId
 *
 * @param params - The parameters for the function
 * @param params.txHistory - The transaction history
 * @param params.txMeta - The transaction meta
 * @returns The history entry that matches the txMeta
 */
export const getMatchingHistoryEntryForWithdrawTxMeta = ({
  txHistory,
  txMeta,
}: {
  txHistory: BridgeStatusControllerState['txHistory'];
  txMeta: TransactionMeta;
}): [string, BridgeHistoryItem] | undefined => {
  const historyEntries = Object.entries(txHistory);

  return historyEntries.find(([_, value]) => {
    if (
      value.withdrawTxMeta?.batchId &&
      value.withdrawTxMeta.batchId === txMeta.batchId
    ) {
      return true;
    }
    return false;
  });
};

export const resolveHistoryKeyForTxMeta = (
  txMeta: TransactionMeta,
  txHistory: BridgeStatusControllerState['txHistory'],
): { historyKey?: string; txMeta: TransactionMeta } => {
  const params = { txHistory, txMeta };
  const matchedBridge = getMatchingHistoryEntryForTxMeta(params);
  const matchedApproval = getMatchingHistoryEntryForApprovalTxMeta(params);
  const matchedDeposit = getMatchingHistoryEntryForDepositTxMeta(params);
  const matchedWithdraw = getMatchingHistoryEntryForWithdrawTxMeta(params);

  return {
    historyKey: (matchedDeposit ??
      // Match swap/bridge/batch src tx
      matchedBridge ??
      // Match history item for approval tx
      matchedApproval ??
      matchedWithdraw)?.[0],
    txMeta,
  };
};

/**
 * Returns the BatchSell history items in the same batch as the provided tx hash.
 *
 * @param txHistory - The bridge status controller's history to search for matching history items
 * @param txHashOrId - the hash or txMeta.id of a single trade in a BatchSell
 * @returns The matching history items for the tx hash and a boolean indicating if it's a 7702 batch.
 * @example
 * getBatchSellHistoryItemsForTxHash(txHistory, id)
 * If id is the hash or txMetaId of a BatchSell trade, it will return the history items for
 * the trade and all other trades in the same batch.
 */
export const getBatchSellHistoryItemsForTxHash = (
  txHistory: BridgeStatusControllerState['txHistory'],
  txHashOrId?: string,
): { historyItems: BridgeHistoryItem[]; is7702Batch: boolean } => {
  const historyItems = Object.values(txHistory);

  if (!txHashOrId) {
    return {
      historyItems: [],
      is7702Batch: false,
    };
  }

  /**
   * Either a delegation tx or a single STX BatchSell trade
   */
  const parentHistoryItem = historyItems.find(
    ({ status, txMetaId }) =>
      status.srcChain.txHash?.toLowerCase() === txHashOrId.toLowerCase() ||
      txMetaId === txHashOrId,
  );

  // Match by batchId or by quoteId
  const matchingHistoryItems =
    parentHistoryItem?.quoteIds?.map((quoteId) => txHistory[quoteId]) ??
    historyItems.filter(
      ({ batchId }) =>
        batchId &&
        parentHistoryItem?.batchId &&
        batchId === parentHistoryItem.batchId,
    );

  return {
    historyItems: matchingHistoryItems.filter((item) => item !== undefined),
    is7702Batch:
      Boolean(parentHistoryItem) &&
      Boolean(parentHistoryItem?.quoteIds?.length),
  };
};

/**
 * Determines the key to use for storing a bridge history item.
 * Uses actionId for pre-submission tracking, or bridgeTxMetaId for post-submission.
 *
 * @deprecated specify an explicit history key instead
 * @param actionId - The action ID used for pre-submission tracking
 * @param bridgeTxMetaId - The transaction meta ID from bridgeTxMeta
 * @param syntheticTransactionId - The transactionId of the intent's placeholder transaction
 * @returns The key to use for the history item
 * @throws Error if neither actionId nor bridgeTxMetaId is provided
 */
export function getHistoryKey(
  actionId: string | undefined,
  bridgeTxMetaId: string | undefined,
  syntheticTransactionId?: string,
): string {
  const historyKey = actionId ?? bridgeTxMetaId ?? syntheticTransactionId;
  if (!historyKey) {
    throw new Error(
      'Cannot add tx to history: either actionId, bridgeTxMeta.id, or syntheticTransactionId must be provided',
    );
  }
  return historyKey;
}

export const getHistoryOverridesFromTxMeta = (
  isStxEnabled: boolean,
  chainId: ChainId,
  txMeta?: Partial<
    Pick<TransactionMeta, 'actionId' | 'id' | 'status' | 'hash' | 'batchId'>
  >,
): Pick<BridgeHistoryItem, 'txMetaId' | 'actionId' | 'batchId'> & {
  status: Partial<Pick<BridgeHistoryItem['status'], 'status'>> &
    Pick<BridgeHistoryItem['status'], 'srcChain'>;
} => {
  const mappedStatus = txMeta?.status
    ? TRANSACTION_STATUS_TO_STATUS_TYPES[txMeta.status]
    : undefined;

  return {
    txMetaId: txMeta?.id,
    actionId: txMeta?.actionId,
    batchId: txMeta?.batchId,
    status: {
      ...(mappedStatus ? { status: mappedStatus } : {}),
      srcChain: {
        chainId,
        // We don't set the initial tx hash for STX transactions because they return a hash on submission
        // but it is not finalized until confirmation on chain
        txHash:
          isNonEvmChainId(chainId) || !isStxEnabled ? txMeta?.hash : undefined,
      },
    },
  };
};

export const getInitialHistoryItem = (
  args: StartPollingForBridgeTxStatusArgs,
): BridgeHistoryItem => {
  const {
    bridgeTxMeta,
    quoteResponse,
    startTime,
    slippagePercentage,
    customSlippage,
    initialDestAssetBalance,
    targetContractAddress,
    approvalTxId,
    isStxEnabled,
    location,
    abTests,
    activeAbTests,
    next,
    accountAddress: selectedAddress,
    originalTransactionId,
    orderId,
    tokenSecurityTypeDestination,
    inputPrimaryDenomination,
    batchSellData,
    withdrawTxMeta,
  } = args;

  const { status: statusOverride, ...overridesFromTxMeta } =
    getHistoryOverridesFromTxMeta(
      isStxEnabled ?? false,
      quoteResponse.quote.srcChainId,
      bridgeTxMeta,
    );

  // Write all non-status fields to state so we can reference the quote in Activity list without the Bridge API
  // We know it's in progress but not the exact status yet
  const txHistoryItem: BridgeHistoryItem = {
    originalTransactionId: originalTransactionId ?? bridgeTxMeta?.id, // Keep original for intent transactions
    ...(orderId && { orderId }),
    quote: quoteResponse.quote,
    quoteId: quoteResponse.quoteId,
    startTime,
    estimatedProcessingTimeInSeconds:
      quoteResponse.estimatedProcessingTimeInSeconds,
    slippagePercentage,
    ...(customSlippage !== undefined && { customSlippage }),
    pricingData: {
      amountSent: quoteResponse?.sentAmount?.amount ?? '0',
      amountSentInUsd: quoteResponse?.sentAmount?.usd ?? undefined,
      quotedGasInUsd: quoteResponse?.gasFee?.total?.usd ?? undefined,
      quotedReturnInUsd: quoteResponse?.toTokenAmount?.usd ?? undefined,
      quotedGasAmount: quoteResponse?.gasFee?.total?.amount ?? undefined,
    },
    initialDestAssetBalance,
    targetContractAddress,
    account: selectedAddress,
    ...overridesFromTxMeta,
    status: {
      status: statusOverride.status ?? StatusTypes.PENDING,
      srcChain: statusOverride.srcChain,
    },
    hasApprovalTx: Boolean(quoteResponse.approval),
    approvalTxId,
    isStxEnabled: Boolean(isStxEnabled),
    featureId: quoteResponse.featureId,
    location,
    ...(abTests && { abTests }),
    ...(activeAbTests && { activeAbTests }),
    ...(tokenSecurityTypeDestination !== undefined && {
      tokenSecurityTypeDestination,
    }),
    ...(inputPrimaryDenomination !== undefined && {
      inputPrimaryDenomination,
    }),
    ...(next && { next }),
    ...(withdrawTxMeta && { withdrawTxMeta }),
  };

  if (batchSellData) {
    txHistoryItem.batchSellData = batchSellData;
  }

  return txHistoryItem;
};

export const shouldPollHistoryItem = (
  historyItem: BridgeHistoryItem,
): boolean => {
  const isIntent = Boolean(historyItem?.quote?.intent);
  const isBridgeTx = isCrossChain(
    historyItem.quote.srcChainId,
    historyItem.quote.destChainId,
  );
  return (
    isBridgeTx ||
    isIntent ||
    isTronChainId(historyItem.quote.srcChainId) ||
    isXrplChainId(historyItem.quote.srcChainId)
  );
};

export const isHistoryItemTooOld = (
  messenger: BridgeStatusControllerMessenger,
  historyItem: BridgeHistoryItem,
): boolean => {
  const maxPendingHistoryItemAgeMs = getMaxPendingHistoryItemAgeMs(messenger);

  return Date.now() - historyItem.startTime > maxPendingHistoryItemAgeMs;
};
