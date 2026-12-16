import { PollingBlockTracker } from '@metamask/eth-block-tracker';
import { providerAsMiddleware } from '@metamask/eth-json-rpc-middleware';
import { InternalProvider } from '@metamask/eth-json-rpc-provider';
import { JsonRpcEngine } from '@metamask/json-rpc-engine';
import type { Json } from '@metamask/utils';
import Ganache from 'ganache';
import EventEmitter from 'node:events';

import createFilterMiddleware, {
  createSubscriptionMiddleware,
} from '../src/index.js';

/**
 * The part of a log that the tests check.
 */
export type TestLog = {
  transactionHash: string;
  topics: string[];
};

type TestRequest = <Result = unknown>(payload: {
  method: string;
  params?: unknown;
}) => Promise<Result>;

type TestSubscription = {
  id: string;
  events: EventEmitter;
  uninstall: () => Promise<unknown>;
};

type TestSubscriptionGenerator = (
  ...args: unknown[]
) => Promise<TestSubscription>;

type TestSetup = {
  ganacheProvider: InternalProvider;
  forceNextBlock: () => Promise<void>;
  engine: JsonRpcEngine;
  provider: InternalProvider;
  request: TestRequest;
  subs: {
    logs: TestSubscriptionGenerator;
    newPendingTransactions: TestSubscriptionGenerator;
    newHeads: TestSubscriptionGenerator;
  };
  blockTracker: PollingBlockTracker;
  trackNextBlock: () => Promise<unknown>;
};

/**
 * Create a block tracker, a provider and an engine with the filter and
 * subscription middleware, all backed by Ganache.
 *
 * @returns The tools used by the tests.
 */
export function createTestSetup(): TestSetup {
  // raw data source
  const { ganacheProvider, forceNextBlock } = createEngineFromGanache();
  // create block trackerfilterId
  const blockTracker = new PollingBlockTracker({
    provider: ganacheProvider,
    pollingInterval: 200,
  });
  // create higher level
  const engine = new JsonRpcEngine();
  const provider = new InternalProvider({ engine });
  const request = provider.request.bind(provider) as unknown as TestRequest;
  // add filter middleware
  engine.push(createFilterMiddleware({ blockTracker, provider }));
  // add subscription middleware
  const subscriptionManager = createSubscriptionMiddleware({
    blockTracker,
    provider,
  });
  engine.push(subscriptionManager.middleware);
  subscriptionManager.events.on('notification', (message) =>
    engine.emit('notification', message),
  );
  // add data source
  engine.push(providerAsMiddleware(ganacheProvider));

  // subs helper
  const subs = createSubsHelper({ provider, engine });

  return {
    ganacheProvider,
    forceNextBlock,
    engine,
    provider,
    request,
    subs,
    blockTracker,
    trackNextBlock,
  };

  async function trackNextBlock(): Promise<unknown> {
    return await new Promise((resolve) => blockTracker.once('latest', resolve));
  }
}

/**
 * Create the helpers that create subscriptions.
 *
 * @param options - Options.
 * @param options.provider - The provider to create subscriptions with.
 * @param options.engine - The engine that emits the notifications.
 * @returns A function per subscription type.
 */
function createSubsHelper({
  provider,
  engine,
}: {
  provider: InternalProvider;
  engine: JsonRpcEngine;
}): TestSetup['subs'] {
  return {
    logs: createSubGenerator({ subType: 'logs', provider, engine }),
    newPendingTransactions: createSubGenerator({
      subType: 'newPendingTransactions',
      provider,
      engine,
    }),
    newHeads: createSubGenerator({ subType: 'newHeads', provider, engine }),
  };
}

/**
 * Create a function that creates a subscription of the given type.
 *
 * @param options - Options.
 * @param options.subType - The type of subscription.
 * @param options.provider - The provider to create the subscription with.
 * @param options.engine - The engine that emits the notifications.
 * @returns The function.
 */
function createSubGenerator({
  subType,
  provider,
  engine,
}: {
  subType: string;
  provider: InternalProvider;
  engine: JsonRpcEngine;
}): TestSubscriptionGenerator {
  return async function (...args: unknown[]): Promise<TestSubscription> {
    const id = await provider.request<Json[], string>({
      method: 'eth_subscribe',
      params: [subType, ...args] as Json[],
    });
    return createNewSub({ id, provider, engine });
  };
}

/**
 * Create the object that tracks a subscription.
 *
 * @param options - Options.
 * @param options.id - The ID of the subscription.
 * @param options.provider - The provider that created the subscription.
 * @param options.engine - The engine that emits the notifications.
 * @returns The subscription.
 */
function createNewSub({
  id,
  provider,
  engine,
}: {
  id: string;
  provider: InternalProvider;
  engine: JsonRpcEngine;
}): TestSubscription {
  // event emitter for emiting subscription hits
  const events = new EventEmitter();
  // filter rpc notifications for matching subscription
  engine.on(
    'notification',
    (message: {
      method: string;
      params: { subscription: string; result: unknown };
    }) => {
      if (message.method !== 'eth_subscription') {
        return;
      }
      const subId = message.params.subscription;
      if (subId !== id) {
        return;
      }
      const value = message.params.result;
      events.emit('notification', value);
    },
  );
  // subscription uninstall method
  async function uninstall(): Promise<unknown> {
    return await provider.request({ method: 'eth_unsubscribe', params: [id] });
  }
  // return custom "subscription" api object
  return {
    id,
    events,
    uninstall,
  };
}

/**
 * Create a Ganache provider, and a function that mines a block.
 *
 * @returns The provider and the function.
 */
function createEngineFromGanache(): {
  ganacheProvider: InternalProvider;
  forceNextBlock: () => Promise<void>;
} {
  // Ganache's provider is EIP-1193 compatible, but is not an `InternalProvider`.
  const ganacheProvider = Ganache.provider() as unknown as InternalProvider;
  return { ganacheProvider, forceNextBlock };

  async function forceNextBlock(): Promise<void> {
    // custom ganache method
    await ganacheProvider.request({ method: 'evm_mine', params: [] });
  }
}

/**
 * Wait for the given duration.
 *
 * @param duration - The duration, in milliseconds.
 * @returns A promise that resolves after the duration.
 */
export async function timeout(duration: number): Promise<void> {
  return await new Promise((resolve) => setTimeout(resolve, duration));
}

/**
 * Deploy a contract that logs the data it is called with.
 *
 * @param options - Options.
 * @param options.tools - The tools created by `createTestSetup`.
 * @param options.from - The account to deploy from.
 * @returns The deployment transaction hash and receipt, and the address of the
 * contract.
 */
export async function deployLogEchoContract({
  tools,
  from,
}: {
  tools: ReturnType<typeof createTestSetup>;
  from: string;
}): Promise<{
  deployTxHash: string;
  deployTxRx: { contractAddress: string };
  contractAddress: string;
}> {
  // https://github.com/kumavis/eth-needlepoint/blob/master/examples/emit-log.js
  const { request } = tools;
  const deployTxHash = await request<string>({
    method: 'eth_sendTransaction',
    params: [
      {
        from,
        data: '0x600e600c600039600e6000f336600060003760005160206000a1',
      },
    ],
  });

  await tools.trackNextBlock();
  const deployTxRx = await request<{ contractAddress: string }>({
    method: 'eth_getTransactionReceipt',
    params: [deployTxHash],
  });
  const { contractAddress } = deployTxRx;
  return {
    deployTxHash,
    deployTxRx,
    contractAddress,
  };
}
