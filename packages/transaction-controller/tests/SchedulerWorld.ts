/**
 * A real TransactionController over an in-memory node. Approvals, signatures,
 * node replies and blocks are released in a seeded random order, sometimes
 * several in one turn of the event loop.
 */
import { RLP } from '@ethereumjs/rlp';
import type { TypedTransaction } from '@ethereumjs/tx';
import { bytesToHex, hexToBytes } from '@metamask/byte-utils';
import type { Hex } from '@metamask/byte-utils';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MessengerActions,
  MessengerEvents,
  MockAnyNamespace,
} from '@metamask/messenger';
import { keccak256 } from 'ethereum-cryptography/keccak';

import { TransactionController } from '../src/TransactionController.js';
import type { TransactionControllerMessenger } from '../src/TransactionController.js';

const ACCOUNT = '0x6bf137f335ea1b8f193b8f6ea92561a60d23a207';
const RECIPIENT = '0x08f137f335ea1b8f193b8f6ea92561a60d23a211';
const CHAIN_ID = '0xaa36a7';
/** Two network clients on one chain. */
export const CLIENTS = ['clientA', 'clientB'] as const;

/** Each run uses its own seed, from 1 up to this number. */
const RUNS = 100;

const toHex = (value: number): Hex => `0x${value.toString(16)}`;

const macrotask = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
};

// The mulberry32 generator: the same seed gives the same numbers in [0, 1).
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    /* oxlint-disable no-bitwise */
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    /* oxlint-enable no-bitwise */
  };
}

type Integer = (min: number, max: number) => number;

type Scheduler = {
  integer: Integer;
  schedule: (label: string, after?: number) => Promise<void>;
  settle: () => Promise<void>;
  released: string[];
};

// Holds events back and releases them in a seeded order.
function createScheduler(seed: number): Scheduler {
  const random = seededRandom(seed);
  const pending: { label: string; after: number; release: () => void }[] = [];
  const released: string[] = [];

  // A whole number from `min` to `max`, both included.
  const integer: Integer = (min, max) =>
    min + Math.floor(random() * (max - min + 1));

  // Resolves once the scheduler picks this event. It is not picked before
  // `after` turns, unless nothing else is waiting.
  const schedule = (label: string, after = 0): Promise<void> =>
    new Promise((resolve) => pending.push({ label, after, release: resolve }));

  const releaseOne = (): string => {
    const due = pending.filter(({ after }) => after <= released.length);
    const choices = due.length > 0 ? due : pending;
    const event = choices[integer(0, choices.length - 1)];
    pending.splice(pending.indexOf(event), 1);
    event.release();
    return event.label;
  };

  // Releases events until none remain.
  const settle = async (): Promise<void> => {
    for (let step = 0; step < 2000; step++) {
      await macrotask();
      if (pending.length === 0) {
        return;
      }
      const together = [releaseOne()];
      // One time in three, the next event is released in the same turn.
      while (pending.length > 0 && integer(0, 2) === 0) {
        together.push(releaseOne());
      }
      released.push(together.join(' + '));
    }
    throw new Error('Schedule did not settle');
  };

  return { integer, schedule, settle, released };
}

type World = {
  controller: TransactionController;
  faults: { send: boolean[] };
  later: <Result>(
    label: string,
    work: () => Result,
    after?: number,
  ) => Promise<Awaited<Result>>;
  settle: () => Promise<void>;
  mine: () => void;
  send: (networkClientId: string) => Promise<void>;
  destroy: () => void;
};

function createWorld(scheduler: Scheduler): World {
  const mempool = new Map<Hex, number>();
  const mined = new Map<Hex, number>();
  const listeners = new Set<(latest: string) => unknown>();
  let minedCount = 0;
  let block = 1;
  let sent = 0;

  // Consumed one per publish; `true` makes the node reject that request.
  const faults = { send: [] as boolean[] };

  // A scheduled event: runs `work` when the scheduler releases it.
  const later = async <Result>(
    label: string,
    work: () => Result,
    after?: number,
  ): Promise<Awaited<Result>> => {
    await scheduler.schedule(label, after);
    return await work();
  };

  // A round trip in two scheduled steps, so the node can act (and other things
  // can happen) before the wallet hears the answer.
  const roundTrip = async <Result>(
    label: string,
    atNode: () => Result,
  ): Promise<Result> => {
    await scheduler.schedule(`node handles ${label}`);
    let outcome: { value: Result } | { error: unknown };
    try {
      outcome = { value: atNode() };
    } catch (error) {
      outcome = { error };
    }
    await scheduler.schedule(`wallet receives ${label}`);
    if ('error' in outcome) {
      throw outcome.error;
    }
    return outcome.value;
  };

  const request = async ({
    method,
    params = [],
  }: {
    method: string;
    params?: unknown[];
  }): Promise<unknown> => {
    switch (method) {
      case 'eth_getTransactionCount':
        return await roundTrip('getTransactionCount', () => toHex(minedCount));

      case 'eth_sendRawTransaction': {
        const raw = hexToBytes(params[0] as Hex);
        const [nonceBytes] = RLP.decode(raw) as Uint8Array[];
        const nonce = nonceBytes.reduce((total, byte) => total * 256 + byte, 0);
        return await roundTrip(`sendRawTransaction nonce ${nonce}`, () => {
          if (faults.send.shift()) {
            throw new Error('node unavailable');
          }
          if (nonce < minedCount) {
            throw new Error('nonce too low');
          }
          const hash = bytesToHex(keccak256(raw));
          mempool.set(hash, nonce);
          return hash;
        });
      }

      case 'eth_getTransactionReceipt': {
        const hash = params[0] as Hex;
        return await roundTrip(`receipt ${hash.slice(0, 10)}`, () => {
          const blockNumber = mined.get(hash);
          return blockNumber === undefined
            ? null
            : {
                status: '0x1',
                blockNumber: toHex(blockNumber),
                blockHash: toHex(blockNumber),
                gasUsed: '0x5208',
              };
        });
      }

      case 'eth_getBlockByHash':
        return await roundTrip('getBlockByHash', () => ({
          baseFeePerGas: '0x1',
          timestamp: '0x1',
        }));

      // Answered at once: the order of these replies is not varied.
      case 'eth_chainId':
        return CHAIN_ID;
      case 'eth_getCode':
        return '0x';
      default:
        throw new Error(`Unexpected request: ${method}`);
    }
  };

  const networkClient = {
    configuration: {
      chainId: CHAIN_ID,
      type: 'custom',
      rpcUrl: 'http://fake.invalid',
      ticker: 'ETH',
    },
    provider: { request },
    blockTracker: {
      getLatestBlock: async (): Promise<string> => toHex(block),
      on: (_event: string, listener: (latest: string) => unknown): void => {
        listeners.add(listener);
      },
      removeListener: (
        _event: string,
        listener: (latest: string) => unknown,
      ): void => {
        listeners.delete(listener);
      },
    },
  };

  const handlers: Record<string, (...args: never[]) => unknown> = {
    'AccountsController:getState': () => ({
      internalAccounts: { accounts: {} },
    }),
    'GasFeeController:fetchGasFeeEstimates': async () => ({}),
    'KeyringController:signTransaction': (transaction: TypedTransaction) =>
      later(
        `keyring signs send ${Number(transaction.value)} with nonce ${Number(transaction.nonce)}`,
        () => transaction.toJSON(),
      ),
    'NetworkController:getEIP1559Compatibility': async () => false,
    'NetworkController:getNetworkClientById': () => networkClient,
    'NetworkController:getNetworkClientRegistry': () =>
      Object.fromEntries(CLIENTS.map((id) => [id, networkClient])),
    'NetworkController:getState': () => ({
      networkConfigurationsByChainId: {},
      selectedNetworkClientId: CLIENTS[0],
    }),
    'RemoteFeatureFlagController:getState': () => ({
      remoteFeatureFlags: {
        confirmations_transactions: {
          // Zero accelerated polls: pending transactions are checked on new
          // blocks only, with no timers.
          acceleratedPolling: { defaultCountMax: 0 },
        },
      },
    }),
  };

  const rootMessenger = new Messenger<
    MockAnyNamespace,
    MessengerActions<TransactionControllerMessenger>,
    MessengerEvents<TransactionControllerMessenger>
  >({ namespace: MOCK_ANY_NAMESPACE });
  for (const [name, handler] of Object.entries(handlers)) {
    rootMessenger.registerActionHandler(name as never, handler as never);
  }
  const messenger: TransactionControllerMessenger = new Messenger({
    namespace: 'TransactionController',
    parent: rootMessenger,
  });
  rootMessenger.delegate({
    messenger,
    actions: [
      ...Object.keys(handlers),
      'ApprovalController:addRequest',
    ] as never,
  });

  const controller = new TransactionController({
    disableSwaps: true,
    getPermittedAccounts: async (): Promise<string[]> => [ACCOUNT],
    hooks: {},
    isFirstTimeInteractionEnabled: (): boolean => false,
    isSimulationEnabled: (): boolean => false,
    messenger,
  });

  rootMessenger.registerActionHandler('ApprovalController:addRequest', (({
    id,
  }: {
    id: string;
  }) => {
    const transaction = controller.state.transactions.find(
      (candidate) => candidate.id === id,
    );
    return later(
      `user approves send ${Number(transaction?.txParams.value)}`,
      () => ({
        resultCallbacks: {
          success: (): void => undefined,
          error: (): void => undefined,
        },
      }),
    );
  }) as never);

  return {
    controller,
    faults,
    later,
    settle: scheduler.settle,
    // Mines the pending transaction at the next nonce, if any.
    mine: (): void => {
      const winner = [...mempool].find(([, nonce]) => nonce === minedCount);
      block += 1;
      if (winner) {
        mined.set(winner[0], block);
        mempool.delete(winner[0]);
        minedCount += 1;
      }
      for (const listener of [...listeners]) {
        listener(toHex(block));
      }
    },
    // Adds a transaction; approval, signing and publishing stay scheduled.
    async send(networkClientId: string): Promise<void> {
      sent += 1;
      const { result } = await controller.addTransaction(
        {
          from: ACCOUNT,
          to: RECIPIENT,
          value: toHex(sent),
          gas: '0x5208',
          gasPrice: '0x3e8',
        },
        { networkClientId, isInternal: true },
      );
      // A rejected publish also rejects `result`; tests assert on the record.
      result.catch(() => undefined);
    },
    destroy: (): void => controller.destroy(),
  };
}

/**
 * Runs `test` once per seed, each in a fresh world; a failure names the seed.
 *
 * @param test - Draws its inputs, drives the world and asserts.
 */
export async function forEachSchedule(
  test: (world: World, integer: Integer) => Promise<void>,
): Promise<void> {
  for (let seed = 1; seed <= RUNS; seed++) {
    const scheduler = createScheduler(seed);
    const world = createWorld(scheduler);
    try {
      await test(world, scheduler.integer);
    } catch (error) {
      throw new Error(
        `Failed with seed ${seed}. One line per turn, in order:\n${scheduler.released.join('\n')}`,
        { cause: error },
      );
    } finally {
      world.destroy();
    }
  }
}
