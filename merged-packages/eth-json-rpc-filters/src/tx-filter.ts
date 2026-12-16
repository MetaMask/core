import type { Hex } from '@metamask/byte-utils';

import { BaseFilter } from './base-filter.js';
import type { FilterUpdate } from './base-filter.js';
import { getBlocksForRange } from './getBlocksForRange.js';
import { incrementHexInt } from './hexUtils.js';
import type { FilterProvider } from './types.js';

export class TxFilter extends BaseFilter<Hex> {
  readonly type = 'tx';

  readonly provider: FilterProvider;

  constructor({ provider }: { provider: FilterProvider }) {
    super();
    this.provider = provider;
  }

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
