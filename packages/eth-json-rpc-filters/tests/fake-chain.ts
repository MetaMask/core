import { InternalProvider } from '@metamask/eth-json-rpc-provider';
import {
  createAsyncMiddleware,
  JsonRpcEngine,
} from '@metamask/json-rpc-engine';
import type { Json } from '@metamask/utils';

const ACCOUNT = '0x1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d';

// A hexadecimal number in its most compact form, as JSON-RPC quantities are.
const QUANTITY_REGEX = /^0x(?:0|[1-9a-f][0-9a-f]*)$/iu;

/**
 * A block of the fake chain, in the shape that `eth_getBlockByNumber` returns
 * when the transactions are not included in full.
 */
type FakeBlock = {
  hash: string;
  parentHash: string;
  sha3Uncles: string;
  miner: string;
  stateRoot: string;
  transactionsRoot: string;
  receiptsRoot: string;
  logsBloom: string;
  difficulty: string;
  number: string;
  gasLimit: string;
  gasUsed: string;
  nonce: string;
  mixHash: string;
  timestamp: string;
  extraData: string;
  transactions: string[];
};

type FakeLog = {
  address: string;
  topics: string[];
  data: string;
  blockNumber: string;
  blockHash: string;
  transactionHash: string;
  transactionIndex: string;
  logIndex: string;
  removed: boolean;
};

type FakeTransactionRequest = {
  from: string;
  to?: string;
  data?: string;
};

type FakeLogQuery = {
  fromBlock?: string;
  toBlock?: string;
  address?: string | string[];
  topics?: (string | string[] | null)[];
};

/**
 * Convert a number to a hexadecimal quantity.
 *
 * @param value - The number.
 * @returns The quantity, without leading zeros.
 */
function toQuantity(value: number): string {
  return `0x${value.toString(16)}`;
}

/**
 * Create a 32 byte hexadecimal value that is derived from a number.
 *
 * @param value - The number.
 * @returns The 32 byte value.
 */
function toWord(value: number): string {
  return `0x${value.toString(16).padStart(64, '0')}`;
}

/**
 * An in-memory chain that mines a block for each transaction, or when it is
 * told to. It supports the requests that the tests make, and a contract that
 * logs the data that it is called with.
 */
export class FakeChain {
  readonly accounts = [ACCOUNT];

  readonly #blocks: FakeBlock[] = [];

  readonly #logs: FakeLog[] = [];

  readonly #contracts = new Set<string>();

  readonly #receipts = new Map<string, { contractAddress: string | null }>();

  #counter = 0;

  constructor() {
    this.#addBlock([]);
  }

  /**
   * Mine a block with no transactions.
   */
  mineBlock(): void {
    this.#addBlock([]);
  }

  /**
   * Handle a JSON-RPC request.
   *
   * @param method - The method.
   * @param params - The params.
   * @returns The result.
   */
  handle(method: string, params: Json): Json {
    const args = Array.isArray(params) ? params : [];
    switch (method) {
      case 'eth_accounts':
        return this.accounts;
      case 'eth_blockNumber':
        return toQuantity(this.#blocks.length - 1);
      case 'eth_getBlockByNumber':
        return this.#getBlock(args[0] as string);
      case 'eth_sendTransaction':
        return this.#sendTransaction(args[0] as FakeTransactionRequest);
      case 'eth_getTransactionReceipt':
        return this.#receipts.get(args[0] as string) ?? null;
      case 'eth_getLogs':
        return this.#getLogs(args[0] as FakeLogQuery);
      default:
        throw new Error(`The fake chain does not support "${method}"`);
    }
  }

  /**
   * Add a block that holds the given transactions.
   *
   * @param transactions - The hashes of the transactions.
   * @returns The block.
   */
  #addBlock(transactions: string[]): FakeBlock {
    const number = this.#blocks.length;
    const block: FakeBlock = {
      hash: toWord(0xb10c0000 + number),
      parentHash: number === 0 ? toWord(0) : this.#blocks[number - 1].hash,
      sha3Uncles: toWord(1),
      miner: ACCOUNT,
      stateRoot: toWord(2),
      transactionsRoot: toWord(3),
      receiptsRoot: toWord(4),
      logsBloom: `0x${'0'.repeat(512)}`,
      difficulty: '0x0',
      number: toQuantity(number),
      gasLimit: '0x1c9c380',
      gasUsed: '0x0',
      nonce: '0x0000000000000000',
      mixHash: toWord(5),
      timestamp: toQuantity(1_700_000_000 + number),
      extraData: '0x',
      transactions,
    };
    this.#blocks.push(block);
    return block;
  }

  /**
   * Get a block.
   *
   * @param blockRef - A block number, or `latest`.
   * @returns The block, or `null` if it does not exist.
   */
  #getBlock(blockRef: string): FakeBlock | null {
    const number = this.#resolveBlockNumber(blockRef);
    return this.#blocks[number] ?? null;
  }

  /**
   * Turn a block reference into a block number.
   *
   * @param blockRef - A block number as a quantity, `latest`, `pending` or
   * `earliest`.
   * @returns The block number.
   * @throws If the reference is not a quantity: a hexadecimal number in its
   * most compact form, without leading zeros. Real nodes reject the others, and
   * `parseInt` would accept values like `0x2oops`.
   */
  #resolveBlockNumber(blockRef: string): number {
    if (blockRef === 'earliest') {
      return 0;
    }
    if (blockRef === 'latest' || blockRef === 'pending') {
      return this.#blocks.length - 1;
    }
    if (!QUANTITY_REGEX.test(blockRef)) {
      throw new Error(`Invalid block number "${blockRef}"`);
    }
    return Number.parseInt(blockRef, 16);
  }

  /**
   * Send a transaction, which mines a block with it. A transaction without a
   * recipient deploys the contract that logs the data it is called with. A
   * transaction to that contract logs its data as a topic.
   *
   * @param transaction - The transaction.
   * @returns The hash of the transaction.
   */
  #sendTransaction(transaction: FakeTransactionRequest): string {
    this.#counter += 1;
    const hash = toWord(0x7a000000 + this.#counter);
    const block = this.#addBlock([hash]);

    if (transaction.to === undefined) {
      const contractAddress = `0x${(0xc0de0000 + this.#counter).toString(16).padStart(40, '0')}`;
      this.#contracts.add(contractAddress);
      this.#receipts.set(hash, { contractAddress });
      return hash;
    }

    this.#receipts.set(hash, { contractAddress: null });
    if (
      this.#contracts.has(transaction.to) &&
      transaction.data?.length === 66
    ) {
      this.#logs.push({
        address: transaction.to,
        topics: [transaction.data],
        data: '0x',
        blockNumber: block.number,
        blockHash: block.hash,
        transactionHash: hash,
        transactionIndex: '0x0',
        logIndex: '0x0',
        removed: false,
      });
    }
    return hash;
  }

  /**
   * Get the logs that match a query.
   *
   * @param query - The query, as in `eth_getLogs`.
   * @returns The matching logs.
   */
  #getLogs(query: FakeLogQuery): FakeLog[] {
    const from = this.#resolveBlockNumber(query.fromBlock ?? 'latest');
    const to = this.#resolveBlockNumber(query.toBlock ?? 'latest');
    const addresses =
      query.address === undefined
        ? undefined
        : [query.address].flat().map((address) => address.toLowerCase());
    return this.#logs.filter((log) => {
      const blockNumber = Number.parseInt(log.blockNumber, 16);
      if (blockNumber < from || blockNumber > to) {
        return false;
      }
      if (addresses && !addresses.includes(log.address)) {
        return false;
      }
      return (query.topics ?? []).every((pattern, index) => {
        if (pattern === null) {
          return true;
        }
        return [pattern].flat().includes(log.topics[index]);
      });
    });
  }
}

/**
 * Create a provider that is backed by a fake chain.
 *
 * @param chain - The chain.
 * @returns The provider.
 */
export function createFakeChainProvider(chain: FakeChain): InternalProvider {
  const engine = new JsonRpcEngine();
  engine.push(
    createAsyncMiddleware(async (request, response) => {
      response.result = chain.handle(request.method, request.params ?? []);
    }),
  );
  return new InternalProvider({ engine });
}
