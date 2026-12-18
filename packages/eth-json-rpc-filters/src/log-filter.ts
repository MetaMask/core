import EthQuery from '@metamask/eth-query';

import { BaseFilterWithHistory } from './base-filter-history.js';
import type { FilterUpdate } from './base-filter.js';
import {
  blockRefIsNumber,
  hexToInt,
  incrementHexInt,
  minBlockRef,
} from './hexUtils.js';
import type { FilterProvider } from './types.js';

/**
 * A log, as returned by `eth_getLogs`. Only the properties that this package
 * uses are listed.
 */
export type Log = {
  address?: string;
  blockNumber: string;
  topics: string[];
  [key: string]: unknown;
};

/**
 * The parameters of `eth_newFilter`.
 */
export type LogFilterParams = {
  fromBlock?: string;
  toBlock?: string;
  address?: string | string[];
  topics?: (string | string[] | null)[];
};

/**
 * The parameters of a log filter, with the defaults applied and the addresses
 * as an array of lowercase addresses.
 */
export type NormalizedLogFilterParams = {
  fromBlock: string;
  toBlock: string;
  address?: string[];
  topics: (string | string[] | null)[];
};

/**
 * A filter that collects the logs that match the given parameters.
 */
export class LogFilter extends BaseFilterWithHistory<Log> {
  readonly type = 'log';

  readonly ethQuery: EthQuery;

  readonly params: NormalizedLogFilterParams;

  /**
   * Construct a log filter.
   *
   * @param options - The options.
   * @param options.provider - The provider used to query logs.
   * @param options.params - The parameters of `eth_newFilter`.
   */
  constructor({
    provider,
    params,
  }: {
    provider?: FilterProvider;
    params?: LogFilterParams;
  }) {
    super();
    // Type assertion: the provider is optional in the options, but `EthQuery`
    // needs it. The filter middleware always passes it.
    this.ethQuery = new EthQuery(provider as FilterProvider);
    const { address, ...rest } = {
      fromBlock: 'latest',
      toBlock: 'latest',
      // Type assertions: these widen the types of the defaults, so that `params`
      // can provide any address or topics.
      address: undefined as string | string[] | undefined,
      topics: [] as (string | string[] | null)[],
      ...params,
    };
    this.params = rest;
    // normalize address parameter
    if (address) {
      // ensure array, then ensure lowercase
      this.params.address = (Array.isArray(address) ? address : [address]).map(
        (value) => value.toLowerCase(),
      );
    }
  }

  /**
   * Resolve the block range of the filter, and add the logs of the blocks up to
   * the current block as the initial results.
   *
   * @param args - The arguments.
   * @param args.currentBlock - The latest block when the filter is installed.
   */
  override async initialize({
    currentBlock,
  }: {
    currentBlock: string;
  }): Promise<void> {
    // resolve params.fromBlock
    let { fromBlock } = this.params;
    if (['latest', 'pending'].includes(fromBlock)) {
      fromBlock = currentBlock;
    }
    if (fromBlock === 'earliest') {
      fromBlock = '0x0';
    }
    this.params.fromBlock = fromBlock;
    // set toBlock for initial lookup
    const toBlock = minBlockRef(this.params.toBlock, currentBlock);
    const params = { ...this.params, toBlock };
    // fetch logs and add to results
    const newLogs = await this._fetchLogs(params);
    this.addInitialResults(newLogs);
  }

  /**
   * Collect the matching logs of the blocks that were added since the last
   * sync.
   *
   * @param update - The blocks that the block tracker reports.
   * @param update.oldBlock - The latest block before the sync.
   * @param update.newBlock - The latest block after the sync.
   */
  override async update({ oldBlock, newBlock }: FilterUpdate): Promise<void> {
    // configure params for this update
    const toBlock = newBlock;
    let fromBlock;
    // oldBlock is empty on first sync
    if (oldBlock) {
      fromBlock = incrementHexInt(oldBlock);
    } else {
      fromBlock = newBlock;
    }
    // fetch logs
    const params = { ...this.params, fromBlock, toBlock };
    const newLogs = await this._fetchLogs(params);
    const matchingLogs = newLogs.filter((log) => this.matchLog(log));

    // add to results
    this.addResults(matchingLogs);
  }

  /**
   * Fetch the logs for the given parameters.
   *
   * @param params - The parameters of the logs to fetch.
   * @returns The logs.
   */
  async _fetchLogs(params: NormalizedLogFilterParams): Promise<Log[]> {
    return await new Promise((resolve, reject) => {
      this.ethQuery.getLogs(params, (error: unknown, logs: Log[]) =>
        // The error is forwarded as is, so that errors from the provider, which
        // are not always `Error` instances, keep their properties (e.g. `code`).
        // oxlint-disable-next-line typescript/prefer-promise-reject-errors
        error ? reject(error) : resolve(logs),
      );
    });
  }

  /**
   * Check whether a log matches the block range, address and topics of the
   * filter.
   *
   * @param log - The log to check.
   * @returns Whether the log matches.
   */
  matchLog(log: Log): boolean {
    // check if block number in bounds:
    if (hexToInt(this.params.fromBlock) >= hexToInt(log.blockNumber)) {
      return false;
    }
    if (
      blockRefIsNumber(this.params.toBlock) &&
      hexToInt(this.params.toBlock) <= hexToInt(log.blockNumber)
    ) {
      return false;
    }

    // address is correct:
    const normalizedLogAddress = log.address?.toLowerCase();
    if (
      this.params.address &&
      normalizedLogAddress &&
      !this.params.address.includes(normalizedLogAddress)
    ) {
      return false;
    }

    // topics match:
    // topics are position-dependant
    // topics can be nested to represent `or` [[a || b], c]
    // topics can be null, representing a wild card for that position
    return this.params.topics.every((topicPattern, index) => {
      // pattern is longer than actual topics
      const logTopic = log.topics[index]?.toLowerCase();
      if (!logTopic) {
        return false;
      }
      // normalize subTopics
      const subtopicsToMatch = Array.isArray(topicPattern)
        ? topicPattern
        : [topicPattern];
      // check for wild card
      if (subtopicsToMatch.includes(null)) {
        return true;
      }
      // check each possible matching topic
      return (
        subtopicsToMatch
          // Type assertion: the wild card was handled above, so no topic is `null`.
          .map((topic) => (topic as string).toLowerCase())
          .includes(logTopic)
      );
    });
  }
}
