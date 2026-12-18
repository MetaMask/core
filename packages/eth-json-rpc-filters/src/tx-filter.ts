import type { Hex } from '@metamask/byte-utils';

import { BaseFilter } from './base-filter.js';
import type { FilterUpdate } from './base-filter.js';
import { getBlocksForRange } from './getBlocksForRange.js';
import { incrementHexInt } from './hexUtils.js';
import type { FilterProvider } from './types.js';

/**
 * A filter that collects the hashes of the transactions in new blocks.
 */
export class TxFilter extends BaseFilter<Hex> {
  readonly type = 'tx';

  readonly provider: FilterProvider;

  /**
   * Construct a transaction filter.
   *
   * @param options - The options.
   * @param options.provider - The provider used to query blocks.
   */
  constructor({ provider }: { provider: FilterProvider }) {
    super();
    this.provider = provider;
  }

  /**
   * Collect the hashes of the transactions in the blocks that were added since
   * the last sync.
   *
   * @param update - The blocks that the block tracker reports.
   * @param update.oldBlock - The latest block before the sync.
   * @param update.newBlock - The latest block after the sync.
   */
  override async update({ oldBlock, newBlock }: FilterUpdate): Promise<void> {
    const toBlock = newBlock;
    const fromBlock = incrementHexInt(oldBlock);
    const blocks = await getBlocksForRange({
      provider: this.provider,
      fromBlock,
      toBlock,
    });
    const blockTxHashes: Hex[] = [];
    for (const block of blocks) {
      blockTxHashes.push(...block.transactions);
    }
    // add to results
    this.addResults(blockTxHashes);
  }
}
