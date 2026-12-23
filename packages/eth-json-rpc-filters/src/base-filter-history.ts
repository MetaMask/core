import { BaseFilter } from './base-filter.js';
import type { FilterUpdate } from './base-filter.js';

/**
 * A filter that tracks all results ever recorded.
 */
export abstract class BaseFilterWithHistory<
  Result = unknown,
> extends BaseFilter<Result> {
  /**
   * All the results that the filter has collected, including the ones whose
   * changes were already retrieved.
   */
  allResults: Result[] = [];

  /**
   * Collect the results for the blocks that were added since the last sync.
   *
   * @param _args - The blocks that the block tracker reports.
   * @throws If the filter does not override this method.
   */
  override async update(_args: FilterUpdate): Promise<void> {
    throw new Error('BaseFilterWithHistory - no update method specified');
  }

  /**
   * Add results to the history, and emit an `update` event for each of them.
   *
   * @param newResults - The results to add.
   */
  override addResults(newResults: Result[]): void {
    this.allResults = this.allResults.concat(newResults);
    super.addResults(newResults);
  }

  /**
   * Add the results that exist when the filter is installed to the history.
   *
   * @param newResults - The results to add.
   */
  override addInitialResults(newResults: Result[]): void {
    this.allResults = this.allResults.concat(newResults);
    super.addInitialResults(newResults);
  }

  /**
   * Get all the results that the filter has collected.
   *
   * @returns All the results.
   */
  getAllResults(): Result[] {
    return this.allResults;
  }
}
