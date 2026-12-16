import type { BridgeClientId } from '@metamask/bridge-controller';
import { StatusTypes } from '@metamask/bridge-controller';

import type {
  BridgeStatusControllerMessenger,
  FetchFunction,
} from './types.js';
import type { BridgeHistoryItem } from './types.js';
import { getJwt } from './utils/authentication.js';
import type { IntentApi, IntentBridgeStatus } from './utils/intent-api.js';
import {
  IntentApiImpl,
  translateIntentOrderToBridgeStatus,
} from './utils/intent-api.js';
import {
  getTransactionMetaById,
  updateTransaction,
} from './utils/transaction.js';
import type {
  IntentStatusResponse,
  IntentOrderStatus,
} from './utils/validators.js';

type IntentStatuses = {
  orderStatus: IntentOrderStatus;
  bridgeStatus: IntentBridgeStatus | null;
};

export class IntentManager {
  readonly #messenger: BridgeStatusControllerMessenger;

  readonly intentApi: IntentApi;

  readonly #intentStatusesByBridgeTxMetaId: Map<string, IntentStatuses> =
    new Map();

  constructor({
    messenger,
    customBridgeApiBaseUrl,
    fetchFn,
  }: {
    messenger: BridgeStatusControllerMessenger;
    customBridgeApiBaseUrl: string;
    fetchFn: FetchFunction;
  }) {
    this.#messenger = messenger;
    this.intentApi = new IntentApiImpl(
      customBridgeApiBaseUrl,
      fetchFn,
      async () => await getJwt(messenger),
    );
  }

  /**
   * Set the intent statuses for a given bridge transaction.
   *
   * @param bridgeTxMetaId - The bridge transaction meta ID (key for storage).
   * @param order - The intent order.
   * @param srcChainId - The source chain ID.
   * @param txHash - The transaction hash.
   * @returns The intent statuses.
   */

  #setIntentStatuses(
    bridgeTxMetaId: string,
    order: IntentStatusResponse,
    srcChainId: number,
    txHash?: string,
  ): IntentStatuses {
    const bridgeStatus = translateIntentOrderToBridgeStatus(
      order,
      srcChainId,
      txHash,
    );
    const intentStatuses: IntentStatuses = {
      orderStatus: order.status,
      bridgeStatus,
    };
    this.#intentStatusesByBridgeTxMetaId.set(bridgeTxMetaId, intentStatuses);
    return intentStatuses;
  }

  /**
   * Get the status of an intent order.
   *
   * @param historyKey - The history key used to store intent statuses.
   * @param srcChainId - The source chain ID.
   * @param protocol - The protocol of the intent.
   * @param clientId - The client ID.
   * @param txHash - Optional tx hash of the settled transaction.
   * @param orderId - The intent order uid to fetch. Defaults to `bridgeTxMetaId`.
   * @returns The intent order mapped status.
   */

  getIntentTransactionStatus = async (
    historyKey: string,
    srcChainId: number,
    protocol: string,
    clientId: BridgeClientId,
    txHash?: string,
    orderId = historyKey,
  ): Promise<IntentStatuses | undefined> => {
    try {
      const orderStatus = await this.intentApi.getOrderStatus(
        orderId,
        protocol,
        srcChainId,
        clientId,
      );

      return this.#setIntentStatuses(
        historyKey,
        orderStatus,
        srcChainId,
        txHash,
      );
    } catch (error: unknown) {
      if (error instanceof Error) {
        throw new Error(
          `[Intent polling] Failed to get intent order status from API: ${error.message}`,
        );
      }
      return undefined;
    }
  };

  /**
   * Sync the transaction status from the intent status.
   *
   * @param bridgeTxMetaId - The bridge transaction meta ID.
   * @param historyItem - The history item.
   */

  syncTransactionFromIntentStatus = (
    bridgeTxMetaId: string,
    historyItem: BridgeHistoryItem,
  ): void => {
    // Update the actual transaction in TransactionController to sync with intent status
    // Use the original transaction ID (not the bridge history key)
    const originalTxId =
      historyItem.originalTransactionId ?? historyItem.txMetaId;
    if (!originalTxId) {
      return;
    }

    const intentStatuses =
      this.#intentStatusesByBridgeTxMetaId.get(bridgeTxMetaId);
    if (!intentStatuses) {
      return;
    }

    try {
      // Merge with existing TransactionMeta to avoid wiping required fields
      const existingTxMeta = getTransactionMetaById(
        this.#messenger,
        originalTxId,
      );
      if (!existingTxMeta) {
        console.warn(
          '[Intent polling] Skipping update, transaction not found',
          { originalTxId, bridgeHistoryKey: bridgeTxMetaId },
        );
        return;
      }
      const { bridgeStatus, orderStatus } = intentStatuses;
      const txHash = bridgeStatus?.txHash;

      const isComplete = bridgeStatus?.status.status === StatusTypes.COMPLETE;
      const isFinalStatus =
        bridgeStatus?.status.status === StatusTypes.COMPLETE ||
        bridgeStatus?.status.status === StatusTypes.FAILED;
      const existingTxReceipt = (
        existingTxMeta as { txReceipt?: Record<string, unknown> }
      ).txReceipt;
      const txReceiptUpdate = txHash
        ? {
            txReceipt: {
              ...existingTxReceipt,
              transactionHash: txHash as `0x${string}` | undefined,
              status: isComplete ? '0x1' : '0x0',
            },
          }
        : {};

      updateTransaction(
        this.#messenger,
        existingTxMeta,
        {
          status: bridgeStatus?.transactionStatus,
          ...(txHash ? { hash: txHash } : {}),
          ...txReceiptUpdate,
        },
        `BridgeStatusController - Intent order status updated: ${orderStatus}`,
      );

      if (isFinalStatus) {
        this.#intentStatusesByBridgeTxMetaId.delete(bridgeTxMetaId);
      }
    } catch (error) {
      console.error('[Intent polling] Failed to update transaction status', {
        originalTxId,
        bridgeHistoryKey: bridgeTxMetaId,
        error,
      });
    }
  };
}
