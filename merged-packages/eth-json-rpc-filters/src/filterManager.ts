import type { BlockTracker } from '@metamask/eth-block-tracker';
import {
  createAsyncMiddleware,
  createScaffoldMiddleware,
} from '@metamask/json-rpc-engine';
import type { JsonRpcMiddleware } from '@metamask/json-rpc-engine';
import type { Json, JsonRpcParams } from '@metamask/utils';
import { Mutex } from 'async-mutex';

import type { BaseFilter, FilterUpdate } from './base-filter.js';
import { BlockFilter } from './block-filter.js';
import { hexToInt, intToHex } from './hexUtils.js';
import { LogFilter } from './log-filter.js';
import type { LogFilterParams } from './log-filter.js';
import { TxFilter } from './tx-filter.js';
import type { FilterProvider } from './types.js';

/**
 * A filter that has been installed by the middleware, which assigns it an ID.
 */
export type InstalledFilter<Filter extends BaseFilter = BaseFilter> = Filter & {
  id: number;
  idHex: string;
};

/**
 * The middleware that implements the filter methods. The methods are also
 * available directly, to create and read filters without a request.
 */
export type EthFilterMiddleware = JsonRpcMiddleware<JsonRpcParams, Json> & {
  /**
   * Install a log filter, like `eth_newFilter`.
   */
  newLogFilter: (
    params?: LogFilterParams,
  ) => Promise<InstalledFilter<LogFilter>>;
  /**
   * Install a block filter, like `eth_newBlockFilter`.
   */
  newBlockFilter: () => Promise<InstalledFilter<BlockFilter>>;
  /**
   * Install a transaction filter, like `eth_newPendingTransactionFilter`.
   */
  newPendingTransactionFilter: () => Promise<InstalledFilter<TxFilter>>;
  /**
   * Uninstall a filter, like `eth_uninstallFilter`. Resolves with whether the
   * filter existed.
   */
  uninstallFilter: (filterIndexHex: string) => Promise<boolean>;
  /**
   * Get the results that were collected since the changes were last retrieved,
   * like `eth_getFilterChanges`.
   */
  getFilterChanges: (filterIndexHex: string) => Promise<unknown[]>;
  /**
   * Get all the logs of a log filter, like `eth_getFilterLogs`.
   */
  getFilterLogs: (filterIndexHex: string) => Promise<unknown[]>;
  /**
   * Uninstall all the filters, which stops listening to the block tracker.
   */
  destroy: () => void;
};

type AnyFilter = BaseFilter;

/**
 * Create the middleware implementing the `eth_newFilter`,
 * `eth_newBlockFilter`, `eth_newPendingTransactionFilter`,
 * `eth_uninstallFilter`, `eth_getFilterChanges` and `eth_getFilterLogs`
 * methods.
 *
 * @param options - Options.
 * @param options.blockTracker - The block tracker used to keep filters up to
 * date.
 * @param options.provider - The provider used to query the chain.
 * @returns The middleware, which also exposes the filter methods directly.
 */
export function createEthFilterMiddleware({
  blockTracker,
  provider,
}: {
  blockTracker: BlockTracker;
  provider: FilterProvider;
}): EthFilterMiddleware {
  // create filter collection
  let filterIndex = 0;
  let filters: Record<number, AnyFilter> = {};
  // create update mutex
  const mutex = new Mutex();
  const waitForFree = mutexMiddlewareWrapper({ mutex });

  // Type assertion: the filter methods and `destroy` are assigned to the
  // middleware below.
  const middleware = createScaffoldMiddleware({
    // install filters
    eth_newFilter: waitForFree(toFilterCreationMiddleware(newLogFilter)),
    eth_newBlockFilter: waitForFree(toFilterCreationMiddleware(newBlockFilter)),
    eth_newPendingTransactionFilter: waitForFree(
      toFilterCreationMiddleware(newPendingTransactionFilter),
    ),
    // uninstall filters
    eth_uninstallFilter: waitForFree(
      toAsyncRpcMiddleware(uninstallFilterHandler),
    ),
    // checking filter changes
    eth_getFilterChanges: waitForFree(toAsyncRpcMiddleware(getFilterChanges)),
    eth_getFilterLogs: waitForFree(toAsyncRpcMiddleware(getFilterLogs)),
  }) as EthFilterMiddleware;

  // setup filter updating and destroy handler
  const filterUpdater = async ({
    oldBlock,
    newBlock,
  }: FilterUpdate): Promise<void> => {
    // lock update reads
    const releaseLock = await mutex.acquire();
    try {
      // process all filters in parallel
      await Promise.all(
        Object.values(filters).map(async (filter) => {
          try {
            await filter.update({ oldBlock, newBlock });
          } catch (error) {
            // handle each error individually so filter update errors don't affect other filters
            console.error(error);
          }
        }),
      );
    } catch (error) {
      // log error so we don't skip the releaseLock
      console.error(error);
    }
    // unlock update reads
    releaseLock();
  };

  // expose filter methods directly
  middleware.newLogFilter = newLogFilter;
  middleware.newBlockFilter = newBlockFilter;
  middleware.newPendingTransactionFilter = newPendingTransactionFilter;
  middleware.uninstallFilter = uninstallFilterHandler;
  middleware.getFilterChanges = getFilterChanges;
  middleware.getFilterLogs = getFilterLogs;

  // expose destroy method for cleanup
  middleware.destroy = (): void => {
    uninstallAllFilters();
  };

  return middleware;

  //
  // new filters
  //

  async function newLogFilter(
    params?: LogFilterParams,
  ): Promise<InstalledFilter<LogFilter>> {
    return await installFilter(new LogFilter({ provider, params }));
  }

  async function newBlockFilter(): Promise<InstalledFilter<BlockFilter>> {
    return await installFilter(new BlockFilter({ provider }));
  }

  async function newPendingTransactionFilter(): Promise<
    InstalledFilter<TxFilter>
  > {
    return await installFilter(new TxFilter({ provider }));
  }

  //
  // get filter changes
  //

  async function getFilterChanges(filterIndexHex: string): Promise<unknown[]> {
    const index = hexToInt(filterIndexHex);
    const filter = filters[index];
    if (!filter) {
      throw new Error(`No filter for index "${index}"`);
    }
    return filter.getChangesAndClear();
  }

  async function getFilterLogs(filterIndexHex: string): Promise<unknown[]> {
    const index = hexToInt(filterIndexHex);
    const filter = filters[index];
    if (!filter) {
      throw new Error(`No filter for index "${index}"`);
    }
    // only return results for log filters
    if (filter instanceof LogFilter) {
      return filter.getAllResults();
    }
    return [];
  }

  //
  // remove filters
  //

  async function uninstallFilterHandler(
    filterIndexHex: string,
  ): Promise<boolean> {
    // check filter exists
    const index = hexToInt(filterIndexHex);
    const filter = filters[index];
    const result = Boolean(filter);
    // uninstall filter
    if (result) {
      await uninstallFilter(index);
    }
    return result;
  }

  //
  // utils
  //

  async function installFilter<Filter extends AnyFilter>(
    filter: Filter,
  ): Promise<InstalledFilter<Filter>> {
    // install filter
    const currentBlock = await blockTracker.getLatestBlock();
    await filter.initialize({ currentBlock });
    // The count is read after the filter is initialized, with nothing awaited
    // before the filter is added, so that concurrent installations do not both
    // see no filters and subscribe to the block tracker twice.
    const prevFilterCount = Object.keys(filters).length;
    filterIndex += 1;
    const installedFilter = Object.assign(filter, {
      id: filterIndex,
      idHex: intToHex(filterIndex),
    });
    filters[filterIndex] = installedFilter;
    // update block tracker subs
    const newFilterCount = Object.keys(filters).length;
    updateBlockTrackerSubs({ prevFilterCount, newFilterCount });
    return installedFilter;
  }

  async function uninstallFilter(index: number): Promise<void> {
    const prevFilterCount = Object.keys(filters).length;
    delete filters[index];
    // update block tracker subs
    const newFilterCount = Object.keys(filters).length;
    updateBlockTrackerSubs({ prevFilterCount, newFilterCount });
  }

  function uninstallAllFilters(): void {
    const prevFilterCount = Object.keys(filters).length;
    filters = {};
    // update block tracker subs
    updateBlockTrackerSubs({ prevFilterCount, newFilterCount: 0 });
  }

  function updateBlockTrackerSubs({
    prevFilterCount,
    newFilterCount,
  }: {
    prevFilterCount: number;
    newFilterCount: number;
  }): void {
    // subscribe
    if (prevFilterCount === 0 && newFilterCount > 0) {
      blockTracker.on('sync', handleSync);
      return;
    }
    // unsubscribe
    if (prevFilterCount > 0 && newFilterCount === 0) {
      blockTracker.removeListener('sync', handleSync);
    }
  }

  function handleSync(update: FilterUpdate): void {
    filterUpdater(update).catch((error) => {
      console.error(error);
    });
  }
}

// helper for turning filter constructors into rpc middleware
function toFilterCreationMiddleware<Params extends unknown[]>(
  createFilterFn: (...args: Params) => Promise<InstalledFilter>,
): JsonRpcMiddleware<JsonRpcParams, Json> {
  return toAsyncRpcMiddleware(async (...args: Params) => {
    const filter = await createFilterFn(...args);
    return filter.idHex;
  });
}

// helper for pulling out req.params and setting res.result
function toAsyncRpcMiddleware<Params extends unknown[]>(
  asyncFn: (...args: Params) => Promise<unknown>,
): JsonRpcMiddleware<JsonRpcParams, Json> {
  return createAsyncMiddleware(async (req, res) => {
    // `apply` is used (rather than a spread) so that object params, which
    // some callers pass, are treated as an empty argument list.
    // Type assertion: the params are passed on as the arguments of the handler,
    // which `JsonRpcParams` does not describe.
    // eslint-disable-next-line prefer-spread
    const result = await asyncFn.apply(null, req.params as unknown as Params);
    // Type assertion: the handlers return `unknown`, but their results are JSON.
    res.result = result as Json;
  });
}

function mutexMiddlewareWrapper({ mutex }: { mutex: Mutex }) {
  return (
    middleware: JsonRpcMiddleware<JsonRpcParams, Json>,
  ): JsonRpcMiddleware<JsonRpcParams, Json> => {
    // TODO: The returned promise is not handled, so an error while waiting for
    // the mutex, or thrown by the middleware, is an unhandled rejection. This
    // is the behaviour from before the migration.
    // oxlint-disable-next-line typescript/no-misused-promises
    return async (req, res, next, end): Promise<void> => {
      // wait for mutex available
      // we can release immediately because
      // we just need to make sure updates aren't active
      const releaseLock = await mutex.acquire();
      releaseLock();
      middleware(req, res, next, end);
    };
  };
}
