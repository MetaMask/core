import type { Hex } from '@metamask/byte-utils';
import type { Json } from '@metamask/utils';

import type { FilterProvider } from './types.js';

/**
 * The block that `eth_getBlockByNumber` returns when the transactions are not
 * included in full. Only the properties that this package uses are listed.
 */
export type Block = {
  hash: Hex;
  parentHash: Hex;
  sha3Uncles: Hex;
  miner: Hex;
  stateRoot: Hex;
  transactionsRoot: Hex;
  receiptsRoot: Hex;
  logsBloom: Hex;
  difficulty: Hex;
  number: Hex;
  gasLimit: Hex;
  gasUsed: Hex;
  nonce: Hex;
  mixHash: Hex;
  timestamp: Hex;
  extraData: Hex;
  transactions: Hex[];
};

export async function getBlocksForRange({
  provider,
  fromBlock,
  toBlock,
}: {
  provider: FilterProvider;
  fromBlock?: string | null;
  toBlock: string;
}): Promise<Block[]> {
  const startBlock = fromBlock || toBlock;

  const fromBlockNumber = hexToInt(startBlock);
  const toBlockNumber = hexToInt(toBlock);
  const blockCountToQuery = toBlockNumber - fromBlockNumber + 1;
  // load all blocks from old to new (inclusive)
  const missingBlockNumbers = Array(blockCountToQuery)
    .fill(undefined)
    .map((_, index) => fromBlockNumber + index)
    .map(intToHex);
  const blockBodies = await Promise.all(
    missingBlockNumbers.map((blockNum) =>
      query(provider, 'eth_getBlockByNumber', [blockNum, false]),
    ),
  );
  return blockBodies.filter((block): block is Block => block !== null);
}

function hexToInt(hexString: string): number {
  return Number.parseInt(hexString, 16);
}

function intToHex(int: number): Hex {
  return `0x${int.toString(16)}`;
}

async function query(
  provider: FilterProvider,
  method: string,
  params: Json[],
): Promise<Block | null> {
  for (let i = 0; i < 3; i++) {
    try {
      // Type assertion: the provider resolves with `Json`, which is the block
      // that `eth_getBlockByNumber` returns.
      return provider.request({
        id: 1,
        jsonrpc: '2.0',
        method,
        params,
      }) as Promise<Block | null>;
    } catch (error) {
      console.error(
        `provider.request failed: ${(error as Error).stack || (error as Error).message || error}`,
      );
    }
  }
  return null;
}
