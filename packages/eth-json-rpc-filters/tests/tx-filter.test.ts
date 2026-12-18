import { describe, expect, it } from 'vitest';

import { TxFilter } from '../src/tx-filter.js';
import type { FilterProvider } from '../src/types.js';

/**
 * Create a provider whose `eth_getBlockByNumber` returns a block that holds a
 * single transaction named after the requested block number.
 *
 * @returns The provider and the block numbers that were requested.
 */
function createProvider(): {
  provider: FilterProvider;
  requestedBlocks: unknown[];
} {
  const requestedBlocks: unknown[] = [];
  // Type assertion: the stub only implements `request`, and returns a partial
  // block with only the properties that the filter reads.
  const provider = {
    request: async ({ params }: { params: unknown[] }) => {
      requestedBlocks.push(params[0]);
      return {
        hash: `0xhash${String(params[0])}`,
        parentHash: '0x0',
        transactions: [`tx-in-${String(params[0])}`],
      };
    },
  } as unknown as FilterProvider;
  return { provider, requestedBlocks };
}

describe('TxFilter', () => {
  it('collects the transactions of the blocks after the old block, up to the new block', async () => {
    const { provider, requestedBlocks } = createProvider();
    const filter = new TxFilter({ provider });

    await filter.update({ oldBlock: '0x1', newBlock: '0x3' });

    expect(requestedBlocks).toStrictEqual(['0x2', '0x3']);
    expect(filter.getChangesAndClear()).toStrictEqual([
      'tx-in-0x2',
      'tx-in-0x3',
    ]);
  });

  it('only queries the new block on the first sync, when there is no old block', async () => {
    const { provider, requestedBlocks } = createProvider();
    const filter = new TxFilter({ provider });

    await filter.update({ oldBlock: null, newBlock: '0x5' });

    expect(requestedBlocks).toStrictEqual(['0x5']);
    expect(filter.getChangesAndClear()).toStrictEqual(['tx-in-0x5']);
  });
});
