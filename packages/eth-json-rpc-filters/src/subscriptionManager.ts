import type { BlockTracker } from '@metamask/eth-block-tracker';
import {
  createAsyncMiddleware,
  createScaffoldMiddleware,
} from '@metamask/json-rpc-engine';
import type { JsonRpcMiddleware } from '@metamask/json-rpc-engine';
import SafeEventEmitter from '@metamask/safe-event-emitter';
import type {
  Json,
  JsonRpcParams,
  JsonRpcRequest,
  PendingJsonRpcResponse,
} from '@metamask/utils';

import type { FilterUpdate } from './base-filter.js';
import { createEthFilterMiddleware } from './filterManager.js';
import type { InstalledFilter } from './filterManager.js';
import { getBlocksForRange } from './getBlocksForRange.js';
import type { Block } from './getBlocksForRange.js';
import { incrementHexInt, unsafeRandomBytes } from './hexUtils.js';
import type { LogFilterParams } from './log-filter.js';
import type { FilterProvider } from './types.js';

type Subscription = {
  type: string;
  destroy: () => Promise<unknown>;
  update?: (update: FilterUpdate) => Promise<void>;
};

/**
 * The middleware that implements `eth_subscribe` and `eth_unsubscribe`.
 */
export type SubscriptionMiddleware = JsonRpcMiddleware<JsonRpcParams, Json> & {
  /**
   * Remove all the subscriptions, and stop emitting notifications.
   */
  destroy: () => void;
};

/**
 * Create the middleware implementing `eth_subscribe` and `eth_unsubscribe`.
 *
 * @param options - Options.
 * @param options.blockTracker - The block tracker used to keep subscriptions
 * up to date.
 * @param options.provider - The provider used to query the chain.
 * @returns The middleware, and an event emitter that emits a `notification`
 * event for each subscription result.
 */
export function createSubscriptionMiddleware({
  blockTracker,
  provider,
}: {
  blockTracker: BlockTracker;
  provider: FilterProvider;
}): { events: SafeEventEmitter; middleware: SubscriptionMiddleware } {
  // state and utilities for handling subscriptions
  const subscriptions: Record<string, Subscription> = {};
  const filterManager = createEthFilterMiddleware({ blockTracker, provider });

  // internal flag
  let isDestroyed = false;

  // create subscriptionManager api object
  const events = new SafeEventEmitter();
  // Type assertion: `destroy` is assigned to the middleware below.
  const middleware = createScaffoldMiddleware({
    eth_subscribe: createAsyncMiddleware(subscribe),
    eth_unsubscribe: createAsyncMiddleware(unsubscribe),
  }) as SubscriptionMiddleware;
  middleware.destroy = destroy;
  return { events, middleware };

  async function subscribe(
    req: JsonRpcRequest,
    res: PendingJsonRpcResponse,
  ): Promise<void> {
    if (isDestroyed) {
      throw new Error(
        'SubscriptionManager - attempting to use after destroying',
      );
    }

    // Type assertion: the params are typed as `JsonRpcParams`, but are read by
    // position. Indexed access (rather than destructuring) is used, so that
    // object params, which some callers pass, are not rejected as non-iterable.
    const params = req.params as unknown as [string, LogFilterParams?];
    const subscriptionType = params[0];
    const filterParams = params[1];
    // subId is 16 byte hex string
    const subId = unsafeRandomBytes(16);

    // create sub
    let sub: Subscription;
    switch (subscriptionType) {
      case 'newHeads':
        sub = createSubNewHeads({ subId });
        break;
      case 'logs': {
        const filter = await filterManager.newLogFilter(filterParams);
        sub = createSubFromFilter({ subId, filter });
        break;
      }
      default:
        throw new Error(
          `SubscriptionManager - unsupported subscription type "${subscriptionType}"`,
        );
    }
    subscriptions[subId] = sub;

    res.result = subId;

    function createSubNewHeads({ subId: id }: { subId: string }): Subscription {
      const newHeadsSub: Subscription = {
        type: subscriptionType,
        destroy: async () => {
          blockTracker.removeListener('sync', handleSync);
        },
        update,
      };

      function handleSync(blockUpdate: FilterUpdate): void {
        update(blockUpdate).catch((error) => {
          console.error(error);
        });
      }

      async function update({
        oldBlock,
        newBlock,
      }: FilterUpdate): Promise<void> {
        // for newHeads
        const toBlock = newBlock;
        const fromBlock = incrementHexInt(oldBlock);
        const rawBlocks = await getBlocksForRange({
          provider,
          fromBlock,
          toBlock,
        });
        const results = rawBlocks
          .map(normalizeBlock)
          .filter((block) => block !== null);
        results.forEach((value) => {
          _emitSubscriptionResult(id, value);
        });
      }

      // check for subscription updates on new block
      blockTracker.on('sync', handleSync);
      return newHeadsSub;
    }

    function createSubFromFilter({
      subId: id,
      filter,
    }: {
      subId: string;
      filter: InstalledFilter;
    }): Subscription {
      filter.on('update', (result) => _emitSubscriptionResult(id, result));
      return {
        type: subscriptionType,
        destroy: async (): Promise<boolean> => {
          return await filterManager.uninstallFilter(filter.idHex);
        },
      };
    }
  }

  async function unsubscribe(
    req: JsonRpcRequest,
    res: PendingJsonRpcResponse,
  ): Promise<void> {
    if (isDestroyed) {
      throw new Error(
        'SubscriptionManager - attempting to use after destroying',
      );
    }

    // Type assertion: the params are typed as `JsonRpcParams`, but are read by
    // position. Indexed access (rather than destructuring) is used, so that
    // object params, which some callers pass, are not rejected as non-iterable.
    const params = req.params as unknown as [string];
    const id = params[0];
    const subscription = subscriptions[id];
    // if missing, return "false" to indicate it was not removed
    if (!subscription) {
      res.result = false;
      return;
    }
    // cleanup subscription
    delete subscriptions[id];
    await subscription.destroy();
    res.result = true;
  }

  function _emitSubscriptionResult(filterIdHex: string, value: unknown): void {
    events.emit('notification', {
      jsonrpc: '2.0',
      method: 'eth_subscription',
      params: {
        subscription: filterIdHex,
        result: value,
      },
    });
  }

  function destroy(): void {
    events.removeAllListeners();
    for (const id of Object.keys(subscriptions)) {
      subscriptions[id]?.destroy().catch((error) => {
        console.error(error);
      });
      delete subscriptions[id];
    }
    isDestroyed = true;
  }
}

type NormalizedBlock = Pick<
  Block,
  | 'hash'
  | 'parentHash'
  | 'sha3Uncles'
  | 'miner'
  | 'stateRoot'
  | 'transactionsRoot'
  | 'receiptsRoot'
  | 'logsBloom'
  | 'difficulty'
  | 'number'
  | 'gasLimit'
  | 'gasUsed'
  | 'nonce'
  | 'mixHash'
  | 'timestamp'
  | 'extraData'
>;

function normalizeBlock(
  block: Block | null | undefined,
): NormalizedBlock | null {
  if (block === null || block === undefined) {
    return null;
  }
  return {
    hash: block.hash,
    parentHash: block.parentHash,
    sha3Uncles: block.sha3Uncles,
    miner: block.miner,
    stateRoot: block.stateRoot,
    transactionsRoot: block.transactionsRoot,
    receiptsRoot: block.receiptsRoot,
    logsBloom: block.logsBloom,
    difficulty: block.difficulty,
    number: block.number,
    gasLimit: block.gasLimit,
    gasUsed: block.gasUsed,
    nonce: block.nonce,
    mixHash: block.mixHash,
    timestamp: block.timestamp,
    extraData: block.extraData,
  };
}
