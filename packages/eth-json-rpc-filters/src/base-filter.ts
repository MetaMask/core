import SafeEventEmitter from '@metamask/safe-event-emitter';

/**
 * The kind of results that a filter collects.
 */
export type FilterType = 'block' | 'log' | 'tx';

/**
 * The blocks that the block tracker reports when it syncs.
 */
export type FilterUpdate = {
  /**
   * The latest block before the sync. This is empty on the first sync.
   */
  oldBlock?: string | null;

  /**
   * The latest block after the sync.
   */
  newBlock: string;
};

/**
 * A filter that collects results as new blocks arrive, and emits an `update`
 * event for each result.
 */
export abstract class BaseFilter<Result = unknown> extends SafeEventEmitter {
  /**
   * The kind of results that the filter collects.
   */
  abstract readonly type: FilterType;

  /**
   * The numeric ID of the filter. This is assigned when the filter is
   * installed by the filter middleware.
   */
  id?: number;

  /**
   * The ID of the filter as a hexadecimal string, which is the ID that is used
   * in the JSON-RPC methods. This is assigned when the filter is installed by
   * the filter middleware.
   */
  idHex?: string;

  /**
   * The results that were collected since the changes were last retrieved.
   */
  updates: Result[] = [];

  /**
   * Set up the filter when it is installed.
   *
   * @param _args - The arguments.
   * @param _args.currentBlock - The latest block when the filter is installed.
   */
  async initialize(_args: { currentBlock: string }): Promise<void> {
    // Nothing to initialize by default.
  }

  /**
   * Collect the results for the blocks that were added since the last sync.
   *
   * @param _args - The blocks that the block tracker reports.
   * @throws If the filter does not override this method.
   */
  async update(_args: FilterUpdate): Promise<void> {
    throw new Error('BaseFilter - no update method specified');
  }

  /**
   * Add results, and emit an `update` event for each of them.
   *
   * @param newResults - The results to add.
   */
  addResults(newResults: Result[]): void {
    this.updates = this.updates.concat(newResults);
    newResults.forEach((result) => this.emit('update', result));
  }

  /**
   * Add the results that exist when the filter is installed. These are ignored
   * by default.
   *
   * @param _newResults - The results to add.
   */
  addInitialResults(_newResults: Result[]): void {
    // Initial results are ignored by default.
  }

  /**
   * Get the results that were collected since this method was last called, and
   * clear them.
   *
   * @returns The collected results.
   */
  getChangesAndClear(): Result[] {
    const { updates } = this;
    this.updates = [];
    return updates;
  }
}
