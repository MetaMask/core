import {
  BaseDataService,
  DataServiceActions,
  DataServiceEvents,
  DataServiceGranularCacheUpdatedEvent,
  DataServiceGranularCacheUpdatedPayload,
  DataServicePollingLeaseActions,
  POLLING_LEASE_GRACE_PERIOD,
} from '@metamask/base-data-service';
import {
  MOCK_ANY_NAMESPACE,
  Messenger,
  MessengerActions,
  MockAnyNamespace,
} from '@metamask/messenger';
import {
  Duration,
  createDeferredPromise,
  inMilliseconds,
} from '@metamask/utils';
import {
  focusManager,
  hashKey,
  InfiniteData,
  InfiniteQueryObserver,
  // MutationObserver is part of the Web API and is therefore a global
  MutationObserver as TanStackQueryMutationObserver,
  QueryClient,
  QueryClientConfig,
  QueryObserver,
  QueryObserverOptions,
} from '@tanstack/query-core';
import assert from 'assert';
import type nock from 'nock';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  AddFollowerResponse,
  ExampleDataService,
  ExampleMessenger,
  GetActivityResponse,
  PageParam,
  serviceName,
} from '../../base-data-service/tests/ExampleDataService.js';
import {
  mockAssets,
  mockAddFollowerRequest,
  mockTransactionsPage1,
  mockTransactionsPage2,
  DEFAULT_ADD_FOLLOWER_REPLY,
} from '../../base-data-service/tests/mocks.js';
import {
  StorageServiceGetItemAction,
  StorageServiceSetItemAction,
  StorageServiceRemoveItemAction,
} from '../../storage-service/src/StorageService-method-action-types.js';
import {
  createUIQueryClient,
  POLLING_INTERVAL_META_KEY,
} from './createUIQueryClient.js';

const DATA_SERVICES = ['ExampleDataService'] as const;

type RootMessenger = Messenger<
  MockAnyNamespace,
  | StorageServiceGetItemAction
  | StorageServiceSetItemAction
  | StorageServiceRemoveItemAction,
  never
>;

/**
 * Handles granular cache update events emitted by data services.
 */
type DataServiceGranularCacheUpdatedHandler = (
  payload: DataServiceGranularCacheUpdatedPayload,
) => void;

/**
 * Create a root messenger.
 *
 * @param args - The arguments.
 * @param args.actionHandlers - The action handlers to mock.
 * @returns The root messenger.
 */
function createRootMessenger({
  actionHandlers = {
    'StorageService:getItem': vi.fn(),
    'StorageService:setItem': vi.fn(),
    'StorageService:removeItem': vi.fn(),
  },
}: {
  actionHandlers?: {
    [
      Action in MessengerActions<RootMessenger> as Action['type']
    ]?: Action['handler'];
  };
} = {}): RootMessenger {
  const messenger: RootMessenger = new Messenger({
    namespace: MOCK_ANY_NAMESPACE,
    captureException: console.error,
  });

  for (const [actionType, actionHandler] of Object.entries(actionHandlers)) {
    // @ts-expect-error TypeScript puts all types and all handlers into
    // two unions, making it impossible to tell which belongs to which
    messenger.registerActionHandler(actionType, actionHandler);
  }

  return messenger;
}

/**
 * Create an ExampleDataService messenger.
 *
 * @param rootMessenger - The root messenger to derive the ExampleDataService
 * messenger from.
 * @returns The ExampleDataService messenger.
 */
function createServiceMessenger(
  rootMessenger = createRootMessenger(),
): ExampleMessenger {
  const messenger: ExampleMessenger = new Messenger({
    namespace: serviceName,
  });
  rootMessenger.delegate({
    actions: [
      'StorageService:getItem',
      'StorageService:setItem',
      'StorageService:removeItem',
    ],
    messenger,
  });
  return messenger;
}

function createClients(config?: QueryClientConfig): {
  service: ExampleDataService;
  clientA: QueryClient;
  clientB: QueryClient;
  messenger: ExampleMessenger;
} {
  const serviceMessenger = createServiceMessenger();
  const service = new ExampleDataService(serviceMessenger);
  const messengerAdapter = {
    call: (
      actionType: `ExampleDataService:${string}`,
      ...params: unknown[]
    ): unknown => {
      if (actionType.startsWith('ExampleDataService:')) {
        // @ts-expect-error TypeScript cannot unify template literals with
        // strings. We can safely assume that the ExampleDataService messenger
        // accepts an action prefixed with "ExampleDataService:", though.
        return serviceMessenger.call(actionType, ...params);
      }
      throw new Error(`Unknown action: ${actionType}`);
    },
    subscribe: (
      eventType: DataServiceGranularCacheUpdatedEvent<'ExampleDataService'>['type'],
      handler: DataServiceGranularCacheUpdatedHandler,
    ): void => {
      serviceMessenger.subscribe(eventType, handler);
    },
    unsubscribe: (
      eventType: DataServiceGranularCacheUpdatedEvent<'ExampleDataService'>['type'],
      handler: DataServiceGranularCacheUpdatedHandler,
    ): void => {
      serviceMessenger.unsubscribe(eventType, handler);
    },
  };

  const clientA = createUIQueryClient(DATA_SERVICES, messengerAdapter, config);
  const clientB = createUIQueryClient(DATA_SERVICES, messengerAdapter, config);

  return { service, clientA, clientB, messenger: serviceMessenger };
}

const getAssetsQueryKey = [
  'ExampleDataService:getAssets',
  [
    'eip155:1/slip44:60',
    'bip122:000000000019d6689c085ae165831e93/slip44:0',
    'eip155:1/erc20:0x6b175474e89094c44da98b954eedeac495271d0f',
  ],
];

const getActivityQueryKey = [
  'ExampleDataService:getActivity',
  '0x4bbeEB066eD09B7AEd07bF39EEe0460DFa261520',
];

const addFollowerMutationKey = ['ExampleDataService:addFollower', '1'];

describe('createUIQueryClient', () => {
  beforeEach(() => {
    // This is necessary to avoid a "Jest did not exit within 1 second" error
    // even for "simple" tests like fetching queries or executing mutations
    vi.useFakeTimers({ toNotFake: ['nextTick', 'setImmediate'] });

    mockAssets();
    mockTransactionsPage1();
    mockTransactionsPage2();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('proxies queries to the underlying service', async () => {
    const { clientA: client, service } = createClients();

    const result = await client.fetchQuery({
      queryKey: getAssetsQueryKey,
    });

    expect(result).toStrictEqual([
      {
        assetId: 'eip155:1/erc20:0x6b175474e89094c44da98b954eedeac495271d0f',
        decimals: 18,
        name: 'Dai Stablecoin',
        symbol: 'DAI',
      },
      {
        assetId: 'bip122:000000000019d6689c085ae165831e93/slip44:0',
        decimals: 8,
        name: 'Bitcoin',
        symbol: 'BTC',
      },
      {
        assetId: 'eip155:1/slip44:60',
        decimals: 18,
        name: 'Ethereum',
        symbol: 'ETH',
      },
    ]);

    service.destroy();
  });

  it('proxies mutations to the underlying service', async () => {
    const { clientA: client, service } = createClients();

    mockAddFollowerRequest();

    const mutationCache = client.getMutationCache();
    const mutation = mutationCache.build(client, {
      mutationKey: addFollowerMutationKey,
    });
    const result = await mutation.execute({});

    expect(result).toStrictEqual({
      followed: [
        {
          profileId: '550e8400-e29b-41d4-a716-446655440000',
          address: '0x1234567890abcdef1234567890abcdef12345678',
          name: 'TraderAlice',
          imageUrl: 'https://example.com/avatar.png',
        },
      ],
    });

    service.destroy();
  });

  it('fetches queries using observers', async () => {
    const { clientA, clientB, service } = createClients();

    const observerA = new QueryObserver(clientA, {
      queryKey: getAssetsQueryKey,
    });

    const observerB = new QueryObserver(clientB, {
      queryKey: getAssetsQueryKey,
    });

    const promiseA = new Promise((resolve) => {
      observerA.subscribe((event) => {
        if (event.status === 'success') {
          resolve(event.data);
        }
      });
    });

    const resultA = await promiseA;

    expect(resultA).toHaveLength(3);

    const promiseB = new Promise((resolve) => {
      observerB.subscribe((event) => {
        if (event.status === 'success') {
          resolve(event.data);
        }
      });
    });

    const resultB = await promiseB;
    expect(resultA).toStrictEqual(resultB);

    observerA.destroy();
    observerB.destroy();
    service.destroy();
  });

  it('executes mutations using observers', async () => {
    const { clientA, clientB, service } = createClients();

    mockAddFollowerRequest();
    mockAddFollowerRequest();

    const observerA = new TanStackQueryMutationObserver<AddFollowerResponse>(
      clientA,
      {
        mutationKey: addFollowerMutationKey,
      },
    );
    const observerB = new TanStackQueryMutationObserver<AddFollowerResponse>(
      clientB,
      {
        mutationKey: addFollowerMutationKey,
      },
    );

    const resultA = await observerA.mutate();
    const resultB = await observerB.mutate();

    expect(resultA.followed).toHaveLength(1);
    expect(resultA).toStrictEqual(resultB);

    observerA.reset();
    observerB.reset();
    service.destroy();
  });

  it('assigns each mutation a distinct `globalId` so concurrent mutations sharing a key stay independent', async () => {
    const { clientA: client, service } = createClients();

    mockAddFollowerRequest();
    mockAddFollowerRequest();

    const observerA = new TanStackQueryMutationObserver<AddFollowerResponse>(
      client,
      { mutationKey: addFollowerMutationKey },
    );
    const observerB = new TanStackQueryMutationObserver<AddFollowerResponse>(
      client,
      { mutationKey: addFollowerMutationKey },
    );

    await Promise.all([observerA.mutate(), observerB.mutate()]);

    const globalMutationIds = client
      .getMutationCache()
      .findAll({ mutationKey: addFollowerMutationKey })
      .map((mutation) => mutation.meta?.globalId);

    expect(globalMutationIds).toHaveLength(2);
    expect(globalMutationIds[0]).toBeDefined();
    expect(globalMutationIds[1]).toBeDefined();
    expect(globalMutationIds[0]).not.toBe(globalMutationIds[1]);

    observerA.reset();
    observerB.reset();
    service.destroy();
  });

  it('assigns a distinct `globalId` to each mutation built from a single observer that mutates more than once', async () => {
    const { clientA: client, service } = createClients();

    mockAddFollowerRequest();
    mockAddFollowerRequest();

    const observer = new TanStackQueryMutationObserver<AddFollowerResponse>(
      client,
      { mutationKey: addFollowerMutationKey },
    );

    await observer.mutate();
    await observer.mutate();

    const globalMutationIds = client
      .getMutationCache()
      .findAll({ mutationKey: addFollowerMutationKey })
      .map((mutation) => mutation.meta?.globalId);

    expect(globalMutationIds).toHaveLength(2);
    expect(globalMutationIds[0]).toBeDefined();
    expect(globalMutationIds[1]).toBeDefined();
    expect(globalMutationIds[0]).not.toBe(globalMutationIds[1]);

    observer.reset();
    service.destroy();
  });

  it('preserves a pending mutation`s `globalId` when the observer`s options are re-defaulted', async () => {
    const { clientA: client, messenger, service } = createClients();

    const { promise: promiseToResolveMutation, resolve: resolveMutation } =
      createDeferredPromise();
    const replyFn = async (): Promise<[number, nock.ReplyBody]> => {
      await promiseToResolveMutation;
      return [
        DEFAULT_ADD_FOLLOWER_REPLY.status,
        DEFAULT_ADD_FOLLOWER_REPLY.body,
      ] as const;
    };
    mockAddFollowerRequest({ replyFn });

    const observer = new TanStackQueryMutationObserver<AddFollowerResponse>(
      client,
      { mutationKey: addFollowerMutationKey },
    );

    const promiseForMutation = observer.mutate();
    vi.advanceTimersByTime(0);

    const mutationFromUi = client
      .getMutationCache()
      .find({ mutationKey: addFollowerMutationKey });
    assert(mutationFromUi);
    const globalIdBeforeReDefaulting = mutationFromUi.meta?.globalId;

    // Simulate a re-render passing a fresh options object (as `useMutation`
    // does) while the mutation is still in flight. This must not mint a new
    // `globalId` for the in-flight mutation.
    observer.setOptions({ mutationKey: addFollowerMutationKey });

    const globalIdAfterReDefaulting = mutationFromUi.meta?.globalId;
    expect(globalIdAfterReDefaulting).toBe(globalIdBeforeReDefaulting);

    resolveMutation();
    await promiseForMutation;

    const { globalId } = mutationFromUi.meta ?? {};

    const hash = hashKey(addFollowerMutationKey);
    messenger.publish(`ExampleDataService:cacheUpdated:${hash}`, {
      objectType: 'mutation',
      type: 'updated',
      state: {
        queries: [],
        mutations: [
          {
            mutationKey: addFollowerMutationKey,
            meta: { globalId },
            state: {
              context: undefined,
              data: { followed: [{ profileId: 'from-service' }] },
              error: null,
              failureCount: 0,
              failureReason: null,
              isPaused: false,
              status: 'success' as const,
              submittedAt: 0,
              variables: undefined,
            },
          },
        ],
      },
    });

    expect(mutationFromUi.state.data).toStrictEqual({
      followed: [{ profileId: 'from-service' }],
    });

    observer.reset();
    service.destroy();
  });

  it('ignores :cacheUpdated events whose referenced mutation carries no `globalId`', async () => {
    const { clientA: client, messenger, service } = createClients();

    mockAddFollowerRequest();

    const observer = new TanStackQueryMutationObserver<AddFollowerResponse>(
      client,
      { mutationKey: addFollowerMutationKey },
    );

    await observer.mutate();

    const mutationFromUi = client
      .getMutationCache()
      .find({ mutationKey: addFollowerMutationKey });
    assert(mutationFromUi);
    const stateBeforeCacheUpdated = mutationFromUi.state;
    const dehydratedMutationFromDataService = {
      mutationKey: addFollowerMutationKey,
      state: {
        context: undefined,
        data: { followed: [] },
        error: null,
        failureCount: 0,
        failureReason: null,
        isPaused: false,
        status: 'success' as const,
        submittedAt: 0,
        variables: undefined,
      },
    };

    const hash = hashKey(addFollowerMutationKey);
    messenger.publish(`ExampleDataService:cacheUpdated:${hash}`, {
      objectType: 'mutation',
      type: 'updated',
      state: {
        queries: [],
        mutations: [dehydratedMutationFromDataService],
      },
    });

    const mutationFromUi2 = client
      .getMutationCache()
      .find({ mutationKey: addFollowerMutationKey });
    assert(mutationFromUi2);
    expect(mutationFromUi2.state).toBe(stateBeforeCacheUpdated);

    observer.reset();
    service.destroy();
  });

  it('ignores `added` :cacheUpdated events so an idle service mutation cannot wipe a settled UI result', async () => {
    const { clientA: client, messenger, service } = createClients();

    mockAddFollowerRequest();

    const observer = new TanStackQueryMutationObserver<AddFollowerResponse>(
      client,
      { mutationKey: addFollowerMutationKey },
    );

    await observer.mutate();

    const mutationFromUi = client
      .getMutationCache()
      .find({ mutationKey: addFollowerMutationKey });
    assert(mutationFromUi);
    expect(mutationFromUi.state.status).toBe('success');
    const settledState = mutationFromUi.state;
    const { globalId } = mutationFromUi.meta ?? {};

    // Replay the kind of event a data service emits when it builds a fresh
    // mutation for the same key: the mutation is included in its initial
    // `idle` state under an `added` event.
    const hash = hashKey(addFollowerMutationKey);
    messenger.publish(`ExampleDataService:cacheUpdated:${hash}`, {
      objectType: 'mutation',
      type: 'added',
      state: {
        queries: [],
        mutations: [
          {
            mutationKey: addFollowerMutationKey,
            meta: { globalId },
            state: {
              context: undefined,
              data: undefined,
              error: null,
              failureCount: 0,
              failureReason: null,
              isPaused: false,
              status: 'idle' as const,
              submittedAt: 0,
              variables: undefined,
            },
          },
        ],
      },
    });

    expect(mutationFromUi.state).toBe(settledState);
    expect(mutationFromUi.state.status).toBe('success');

    observer.reset();
    service.destroy();
  });

  it('preserves mutations that share a mutation key with an action on the data service but were not actually routed through the data service', async () => {
    const { clientA: client, service } = createClients();

    mockAddFollowerRequest();

    const serviceObserver =
      new TanStackQueryMutationObserver<AddFollowerResponse>(client, {
        mutationKey: addFollowerMutationKey,
      });
    await serviceObserver.mutate();

    const customObserver = new TanStackQueryMutationObserver<string>(client, {
      mutationKey: addFollowerMutationKey,
      mutationFn: async (): Promise<string> => 'custom-result',
    });
    await customObserver.mutate();

    const mutations = client
      .getMutationCache()
      .findAll({ mutationKey: addFollowerMutationKey });

    expect(mutations).toHaveLength(2);
    expect(mutations[1].state.data).toBe('custom-result');
    // The mutation with a custom `mutationFn` is never routed to the data
    // service, so it must not be tagged with a `globalId`.
    expect(mutations[1].meta?.globalId).toBeUndefined();

    customObserver.reset();
    serviceObserver.reset();
    service.destroy();
  });

  it('fetches queries using observers in the same client', async () => {
    const { clientA, service } = createClients();

    const observerA = new QueryObserver(clientA, {
      queryKey: getAssetsQueryKey,
    });

    const observerB = new QueryObserver(clientA, {
      queryKey: getAssetsQueryKey,
    });

    const promiseA = new Promise((resolve) => {
      observerA.subscribe((event) => {
        if (event.status === 'success') {
          resolve(event.data);
        }
      });
    });

    const resultA = await promiseA;

    expect(resultA).toHaveLength(3);

    const promiseB = new Promise((resolve) => {
      observerB.subscribe((event) => {
        if (event.status === 'success') {
          resolve(event.data);
        }
      });
    });

    const resultB = await promiseB;
    expect(resultA).toStrictEqual(resultB);

    observerA.destroy();
    observerB.destroy();
    service.destroy();
  });

  it('executes mutations using observers in the same client', async () => {
    const { clientA, service } = createClients();

    mockAddFollowerRequest();
    mockAddFollowerRequest();

    const observerA = new TanStackQueryMutationObserver<AddFollowerResponse>(
      clientA,
      {
        mutationKey: addFollowerMutationKey,
      },
    );
    const observerB = new TanStackQueryMutationObserver<AddFollowerResponse>(
      clientA,
      {
        mutationKey: addFollowerMutationKey,
      },
    );

    const resultA = await observerA.mutate();
    const resultB = await observerB.mutate();

    expect(resultA.followed).toHaveLength(1);
    expect(resultA).toStrictEqual(resultB);

    observerA.reset();
    observerB.reset();
    service.destroy();
  });

  it('synchronizes caches after invalidation', async () => {
    const { clientA, clientB, service } = createClients();

    const observerA = new QueryObserver(clientA, {
      queryKey: getAssetsQueryKey,
    });

    const observerB = new QueryObserver(clientB, {
      queryKey: getAssetsQueryKey,
    });

    const promiseA = new Promise((resolve) => {
      observerA.subscribe((event) => {
        if (event.status === 'success' && !event.isFetching) {
          resolve(event.data);
        }
      });
    });

    const promiseB = new Promise((resolve) => {
      observerB.subscribe((event) => {
        if (event.status === 'success' && !event.isFetching) {
          resolve(event.data);
        }
      });
    });

    await Promise.all([promiseA, promiseB]);

    // Advance the full gcTime of ExampleDataService
    vi.advanceTimersByTime(inMilliseconds(1, Duration.Day));

    // Replace the mock response and invalidate
    mockAssets({
      status: 200,
      body: [],
    });

    await clientA.invalidateQueries();

    const queryDataA = clientA.getQueryData(getAssetsQueryKey);
    const queryDataB = clientB.getQueryData(getAssetsQueryKey);

    expect(queryDataA).toStrictEqual([]);
    expect(queryDataB).toStrictEqual([]);

    observerA.destroy();
    observerB.destroy();
    service.destroy();
  });

  it('supports customizing query invalidation', async () => {
    const { clientA, messenger, service } = createClients();

    const spy = vi.spyOn(messenger, 'call');

    const observer = new QueryObserver(clientA, {
      queryKey: getAssetsQueryKey,
    });

    const promise = new Promise((resolve) => {
      observer.subscribe((event) => {
        if (event.status === 'success') {
          resolve(event.data);
        }
      });
    });

    await promise;

    // Replace the mock response and invalidate
    mockAssets({
      status: 200,
      body: [],
    });

    await clientA.invalidateQueries(
      { queryKey: getAssetsQueryKey, refetchType: 'all' },
      { throwOnError: true },
    );

    expect(spy).toHaveBeenCalledWith(
      'ExampleDataService:invalidateQueries',
      { queryKey: getAssetsQueryKey, refetchType: 'all' },
      { throwOnError: true },
    );

    observer.destroy();
    service.destroy();
  });

  it('does not remove entries from the query cache if query observers still are subscribed', async () => {
    const { clientA, clientB, service } = createClients();

    const observerA = new QueryObserver(clientA, {
      queryKey: getAssetsQueryKey,
    });

    const observerB = new QueryObserver(clientB, {
      queryKey: getAssetsQueryKey,
    });

    const promiseA = new Promise((resolve) => {
      observerA.subscribe((event) => {
        if (event.status === 'success' && !event.isFetching) {
          resolve(event.data);
        }
      });
    });

    const promiseB = new Promise((resolve) => {
      observerB.subscribe((event) => {
        if (event.status === 'success' && !event.isFetching) {
          resolve(event.data);
        }
      });
    });

    vi.advanceTimersByTime(0);

    await Promise.all([promiseA, promiseB]);

    // Advance the full gcTime of ExampleDataService
    vi.advanceTimersByTime(inMilliseconds(1, Duration.Day));

    const queryData = clientA.getQueryData(getAssetsQueryKey);
    expect(queryData).toBeDefined();
    expect(queryData).toStrictEqual(clientB.getQueryData(getAssetsQueryKey));

    observerA.destroy();
    observerB.destroy();
    service.destroy();
  });

  it('does not remove entries from the mutation cache if mutation observers still are subscribed', async () => {
    const { clientA, clientB, service } = createClients();
    const { promise: promiseToResolveMutation, resolve: resolveMutation } =
      createDeferredPromise();
    const replyFn = async (): Promise<[number, nock.ReplyBody]> => {
      await promiseToResolveMutation;
      return [
        DEFAULT_ADD_FOLLOWER_REPLY.status,
        DEFAULT_ADD_FOLLOWER_REPLY.body,
      ] as const;
    };
    mockAddFollowerRequest({ replyFn });
    mockAddFollowerRequest({ replyFn });

    const observerA = new TanStackQueryMutationObserver(clientA, {
      mutationKey: addFollowerMutationKey,
    });
    const observerB = new TanStackQueryMutationObserver(clientB, {
      mutationKey: addFollowerMutationKey,
    });

    const promiseA = observerA.mutate();
    const promiseB = observerB.mutate();

    vi.advanceTimersByTime(0);

    const mutationBeforeRemovalA = clientA
      .getMutationCache()
      .find({ mutationKey: addFollowerMutationKey });
    const mutationBeforeRemovalB = clientB
      .getMutationCache()
      .find({ mutationKey: addFollowerMutationKey });
    expect(mutationBeforeRemovalA).toBeDefined();
    expect(mutationBeforeRemovalB).toBeDefined();

    resolveMutation();

    await Promise.all([promiseA, promiseB]);

    // Advance the full gcTime of ExampleDataService
    vi.advanceTimersByTime(inMilliseconds(1, Duration.Day));

    const mutationDataAfterRemovalA = clientA
      .getMutationCache()
      .find({ mutationKey: addFollowerMutationKey });
    const mutationDataAfterRemovalB = clientB
      .getMutationCache()
      .find({ mutationKey: addFollowerMutationKey });
    expect(mutationDataAfterRemovalA).toBeDefined();
    expect(mutationDataAfterRemovalB).toBeDefined();

    observerA.reset();
    observerB.reset();
    service.destroy();
  });

  it('cleans up removed query cache entries once all query observers are removed', async () => {
    const defaultOptions = {
      queries: { gcTime: inMilliseconds(5, Duration.Minute) },
    };

    const { clientA, clientB, service } = createClients({ defaultOptions });

    const observerA = new QueryObserver(clientA, {
      queryKey: getAssetsQueryKey,
    });

    const observerB = new QueryObserver(clientB, {
      queryKey: getAssetsQueryKey,
    });

    const promiseA = new Promise((resolve) => {
      observerA.subscribe((event) => {
        if (event.status === 'success' && !event.isFetching) {
          resolve(event.data);
        }
      });
    });

    const promiseB = new Promise((resolve) => {
      observerB.subscribe((event) => {
        if (event.status === 'success' && !event.isFetching) {
          resolve(event.data);
        }
      });
    });

    vi.advanceTimersByTime(0);

    await Promise.all([promiseA, promiseB]);

    // Advance the full gcTime of ExampleDataService
    vi.advanceTimersByTime(inMilliseconds(1, Duration.Day));

    const queryData = clientA.getQueryData(getAssetsQueryKey);

    expect(queryData).toBeDefined();
    expect(queryData).toStrictEqual(clientB.getQueryData(getAssetsQueryKey));

    observerA.destroy();
    observerB.destroy();

    vi.advanceTimersByTime(inMilliseconds(5, Duration.Minute));

    expect(clientA.getQueryData(getAssetsQueryKey)).toBeUndefined();
    service.destroy();
  });

  it('cleans up removed mutation cache entries once all mutation observers are removed', async () => {
    const defaultOptions = {
      mutations: { gcTime: inMilliseconds(5, Duration.Minute) },
    };

    const { clientA, clientB, service } = createClients({ defaultOptions });
    mockAddFollowerRequest();
    mockAddFollowerRequest();

    const observerA = new TanStackQueryMutationObserver(clientA, {
      mutationKey: addFollowerMutationKey,
    });

    const observerB = new TanStackQueryMutationObserver(clientB, {
      mutationKey: addFollowerMutationKey,
    });

    const promiseA = observerA.mutate();
    const promiseB = observerB.mutate();

    vi.advanceTimersByTime(0);

    await Promise.all([promiseA, promiseB]);

    // Advance the full gcTime of ExampleDataService
    vi.advanceTimersByTime(inMilliseconds(1, Duration.Day));

    const mutationBeforeRemovalA = clientA
      .getMutationCache()
      .find({ mutationKey: addFollowerMutationKey });
    const mutationBeforeRemovalB = clientB
      .getMutationCache()
      .find({ mutationKey: addFollowerMutationKey });
    expect(mutationBeforeRemovalA).toBeDefined();
    expect(mutationBeforeRemovalB).toBeDefined();

    observerA.reset();
    observerB.reset();

    vi.advanceTimersByTime(inMilliseconds(5, Duration.Minute));

    const mutationDataAfterRemovalA = clientA
      .getMutationCache()
      .find({ mutationKey: addFollowerMutationKey });
    const mutationDataAfterRemovalB = clientB
      .getMutationCache()
      .find({ mutationKey: addFollowerMutationKey });
    expect(mutationDataAfterRemovalA).toBeUndefined();
    expect(mutationDataAfterRemovalB).toBeUndefined();

    service.destroy();
  });

  it('fetches using paginated query observers', async () => {
    const { clientA, clientB, service } = createClients();

    const getPreviousPageParam = ({
      pageInfo,
    }: GetActivityResponse): PageParam | undefined =>
      pageInfo.hasPreviousPage ? { before: pageInfo.startCursor } : undefined;
    const getNextPageParam = ({
      pageInfo,
    }: GetActivityResponse): PageParam | undefined =>
      pageInfo.hasNextPage ? { after: pageInfo.endCursor } : undefined;

    const observerA = new InfiniteQueryObserver(clientA, {
      queryKey: getActivityQueryKey,
      initialPageParam: null,
      getNextPageParam,
      getPreviousPageParam,
    });

    const observerB = new InfiniteQueryObserver(clientB, {
      queryKey: getActivityQueryKey,
      initialPageParam: null,
      getNextPageParam,
      getPreviousPageParam,
    });

    const promiseA = new Promise<InfiniteData<GetActivityResponse>>(
      (resolve) => {
        observerA.subscribe((event) => {
          if (event.status === 'success') {
            resolve(event.data);
          }
        });
      },
    );

    const resultA = await promiseA;

    expect(resultA.pages[0].data).toHaveLength(3);

    const promiseB = new Promise<InfiniteData<GetActivityResponse>>(
      (resolve) => {
        observerB.subscribe((event) => {
          if (event.status === 'success') {
            resolve(event.data);
          }
        });
      },
    );

    const resultB = await promiseB;
    expect(resultA).toStrictEqual(resultB);

    // Advance the full gcTime of ExampleDataService
    vi.advanceTimersByTime(inMilliseconds(1, Duration.Day));

    const nextPageResult = await observerA.fetchNextPage();
    expect(nextPageResult.data?.pages).toHaveLength(2);

    expect(clientA.getQueryData(getActivityQueryKey)).toStrictEqual(
      clientB.getQueryData(getActivityQueryKey),
    );

    observerA.destroy();
    observerB.destroy();
    service.destroy();
  });

  it('errors if query observer attempts to use default query function without a data service', async () => {
    const { clientA } = createClients();

    const observer = new QueryObserver(clientA, {
      queryKey: ['query'],
      retry: false,
    });

    const promise = new Promise<Error>((_resolve, reject) => {
      observer.subscribe((event) => {
        if (event.status === 'error') {
          reject(event.error);
        }
      });
    });

    await expect(promise).rejects.toThrow(
      "You must pass a `queryKey` that calls an action on the messenger provided to `createUIQueryClient`, e.g. `queryKey: ['ExampleDataService:getAssets', ...]`.",
    );
  });

  it('errors if mutation observer attempts to use default mutation function without a data service', async () => {
    const { clientA } = createClients();
    const observer = new TanStackQueryMutationObserver(clientA, {
      mutationKey: ['mutation'],
    });

    await expect(observer.mutate()).rejects.toThrow(
      "You must pass a `mutationKey` that calls an action on the messenger provided to `createUIQueryClient`, e.g. `mutationKey: ['ExampleDataService:createOrder', ...]`.",
    );
  });

  it('ignores attempts to invalidate non-data service queries', async () => {
    const { clientA, messenger } = createClients();

    const spy = vi.spyOn(messenger, 'call');

    const observer = new QueryObserver(clientA, {
      queryKey: ['query'],
      retry: false,
    });

    const promise = new Promise<void>((resolve) => {
      observer.subscribe(() => {
        resolve();
      });
    });

    await promise;

    await clientA.invalidateQueries({ queryKey: ['query'] });

    expect(spy).not.toHaveBeenCalled();
  });

  it('ignores non-data service queries', async () => {
    const { clientA, messenger } = createClients();

    const callSpy = vi.spyOn(messenger, 'call');
    const subscribeSpy = vi.spyOn(messenger, 'subscribe');

    const observer = new QueryObserver(clientA, {
      queryKey: [1, 2, 3],
      queryFn: (): string => 'foo',
      retry: false,
    });

    await new Promise<void>((resolve) => {
      observer.subscribe((event) => {
        if (event.status === 'success') {
          resolve();
        }
      });
    });

    expect(callSpy).not.toHaveBeenCalled();
    expect(subscribeSpy).not.toHaveBeenCalled();
  });

  it('ignores non-data service mutations', async () => {
    const { clientA, messenger } = createClients();

    const callSpy = vi.spyOn(messenger, 'call');
    const subscribeSpy = vi.spyOn(messenger, 'subscribe');

    const observer = new TanStackQueryMutationObserver(clientA, {
      mutationKey: [1, 2, 3],
      mutationFn: async (): Promise<string> => 'foo',
      retry: false,
    });

    await observer.mutate();

    expect(callSpy).not.toHaveBeenCalled();
    expect(subscribeSpy).not.toHaveBeenCalled();
  });
});

const counterServiceName = 'CounterDataService';

const getCountQueryKey = ['CounterDataService:getCount', 'a'];

type CounterMessenger = Messenger<
  typeof counterServiceName,
  | DataServiceActions<typeof counterServiceName>
  | DataServicePollingLeaseActions<typeof counterServiceName>
  | {
      type: `${typeof counterServiceName}:getCount`;
      handler: CounterDataService['getCount'];
    }
  | {
      type: `${typeof counterServiceName}:getDoubleCount`;
      handler: CounterDataService['getDoubleCount'];
    },
  DataServiceEvents<typeof counterServiceName>
>;

/**
 * A data service whose only query returns how many times it has been fetched
 * from its source, so that tests can tell fetches apart.
 */
class CounterDataService extends BaseDataService<
  typeof counterServiceName,
  CounterMessenger
> {
  /**
   * The number of times each counter has been fetched from its source.
   */
  readonly fetchCounts = new Map<string, number>();

  constructor(messenger: CounterMessenger) {
    super({ name: counterServiceName, messenger });

    messenger.registerActionHandler(
      `${counterServiceName}:getCount`,
      this.getCount.bind(this),
    );
    messenger.registerActionHandler(
      `${counterServiceName}:getDoubleCount`,
      this.getDoubleCount.bind(this),
    );
  }

  async getCount(id: string): Promise<number> {
    return await this.fetchQuery({
      queryKey: [`${this.name}:getCount`, id],
      queryFn: async () => {
        const fetchCount = (this.fetchCounts.get(id) ?? 0) + 1;
        this.fetchCounts.set(id, fetchCount);
        return fetchCount;
      },
      // Long enough that only polling can explain a refetch.
      staleTime: inMilliseconds(1, Duration.Day),
    });
  }

  /**
   * A method that derives its result from another query, and so has no query
   * of its own in the cache of the service.
   *
   * @param id - The ID of the counter.
   * @returns Twice the count.
   */
  async getDoubleCount(id: string): Promise<number> {
    return (await this.getCount(id)) * 2;
  }
}

type CounterMessengerAdapter = Parameters<
  typeof createUIQueryClient<[typeof counterServiceName]>
>[1];

/**
 * Create a CounterDataService along with a stand-in for the connection between
 * a UI and the background that the service runs in.
 *
 * @returns The service, a function for creating a UI query client connected to
 * it, and functions for simulating failures of the connection and the service.
 */
function createPollingClients(): {
  getService: () => CounterDataService;
  createClient: () => {
    client: QueryClient;
    getCalls: (action: string) => unknown[][];
    disappear: () => void;
  };
  restartService: () => void;
  removeLeaseSupport: () => void;
} {
  const createService = (): {
    service: CounterDataService;
    messenger: CounterMessenger;
  } => {
    const messenger: CounterMessenger = new Messenger({
      namespace: counterServiceName,
    });
    return { service: new CounterDataService(messenger), messenger };
  };

  let current = createService();
  let hasLeaseSupport = true;
  // The stand-in connection subscribes again after the service restarts.
  const subscriptions = new Set<
    Parameters<CounterMessengerAdapter['subscribe']>
  >();

  return {
    getService: () => current.service,
    createClient: () => {
      let isConnected = true;
      const calls: [string, ...unknown[]][] = [];
      const adapter: CounterMessengerAdapter = {
        call: (actionType, ...params) => {
          if (!isConnected) {
            // A UI that has gone away sends nothing more.
            return new Promise(() => undefined);
          }

          calls.push([actionType, ...params]);

          if (!hasLeaseSupport && actionType.endsWith('PollingLease')) {
            throw new Error(
              `A handler for ${actionType} has not been registered`,
            );
          }

          // @ts-expect-error TypeScript cannot unify template literals with
          // strings.
          return current.messenger.call(actionType, ...params);
        },
        subscribe: (eventType, handler) => {
          subscriptions.add([eventType, handler]);
          current.messenger.subscribe(eventType, handler);
        },
        unsubscribe: (eventType, handler) => {
          current.messenger.unsubscribe(eventType, handler);
        },
      };

      return {
        client: createUIQueryClient([counterServiceName], adapter),
        getCalls: (action) =>
          calls
            .filter(([actionType]) => actionType.endsWith(`:${action}`))
            .map(([, ...params]) => params),
        disappear: () => {
          isConnected = false;
        },
      };
    },
    restartService: () => {
      current.service.destroy();
      current = createService();
      for (const subscription of subscriptions) {
        current.messenger.subscribe(...subscription);
      }
    },
    removeLeaseSupport: () => {
      hasLeaseSupport = false;
    },
  };
}

/**
 * Create an observer that asks for a counter to be polled, in the way that
 * `useQuery` from this package does when given a `refetchInterval`.
 *
 * @param client - The UI query client.
 * @param interval - The polling interval in milliseconds.
 * @param options - Additional options for the observer.
 * @returns The observer.
 */
function createPollingObserver(
  client: QueryClient,
  interval: number,
  options: Partial<QueryObserverOptions> = {},
): QueryObserver {
  const observerOptions: QueryObserverOptions = {
    queryKey: getCountQueryKey,
    staleTime: 0,
    retry: false,
    meta: { [POLLING_INTERVAL_META_KEY]: interval },
    ...options,
  };
  return new QueryObserver(client, observerOptions);
}

describe('createUIQueryClient polling', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toNotFake: ['nextTick', 'setImmediate'] });
  });

  afterEach(() => {
    focusManager.setFocused(undefined);
    vi.useRealTimers();
  });

  it('has the data service poll a query while it is observed with a polling interval, and receives the polled data through cache updates', async () => {
    const { getService, createClient } = createPollingClients();
    const { client, getCalls } = createClient();
    const observer = createPollingObserver(client, 10_000);

    const unsubscribe = observer.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(0);

    expect(observer.getCurrentResult().data).toBe(1);
    expect(getCalls('acquirePollingLease')).toStrictEqual([
      [getCountQueryKey, { holderId: expect.any(String), interval: 10_000 }],
    ]);

    // `getCount` has a `staleTime` of 1 day, so only polling in the data
    // service refetches it.
    await vi.advanceTimersByTimeAsync(10_000);

    expect(getService().fetchCounts.get('a')).toBe(2);
    expect(observer.getCurrentResult().data).toBe(2);

    await vi.advanceTimersByTimeAsync(20_000);

    expect(getService().fetchCounts.get('a')).toBe(4);
    expect(observer.getCurrentResult().data).toBe(4);
    // The UI fetched the query when the observer was added and has not had to
    // since, because the polled data arrived through `:cacheUpdated`.
    expect(getCalls('getCount')).toHaveLength(1);
    // The lease was renewed once per interval.
    expect(getCalls('acquirePollingLease')).toHaveLength(4);

    unsubscribe();
    getService().destroy();
  });

  it('releases the lease when the last observer with a polling interval is removed, which stops the polling', async () => {
    const initialTimerCount = vi.getTimerCount();
    const { getService, createClient } = createPollingClients();
    const { client, getCalls } = createClient();
    const observer = createPollingObserver(client, 10_000);
    const unsubscribe = observer.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(10_000);

    expect(getService().fetchCounts.get('a')).toBe(2);

    unsubscribe();
    await vi.advanceTimersByTimeAsync(0);

    expect(getCalls('releasePollingLease')).toStrictEqual([
      [getCountQueryKey, expect.any(String)],
    ]);

    await vi.advanceTimersByTimeAsync(60_000);

    expect(getService().fetchCounts.get('a')).toBe(2);
    expect(getCalls('acquirePollingLease')).toHaveLength(2);

    client.clear();

    expect(vi.getTimerCount()).toBe(initialTimerCount);
  });

  it('shares one polling loop between observers in different UI clients, until the last one is removed', async () => {
    const { getService, createClient } = createPollingClients();
    const uiA = createClient();
    const uiB = createClient();
    const observerA = createPollingObserver(uiA.client, 10_000);
    const observerB = createPollingObserver(uiB.client, 10_000);
    const unsubscribeA = observerA.subscribe(() => undefined);
    const unsubscribeB = observerB.subscribe(() => undefined);

    await vi.advanceTimersByTimeAsync(10_000);

    // One fetch for both when they were added, and one poll for both.
    expect(getService().fetchCounts.get('a')).toBe(2);
    expect(observerA.getCurrentResult().data).toBe(2);
    expect(observerB.getCurrentResult().data).toBe(2);
    expect(uiA.getCalls('acquirePollingLease')[0][1]).not.toStrictEqual(
      uiB.getCalls('acquirePollingLease')[0][1],
    );

    unsubscribeA();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(getService().fetchCounts.get('a')).toBe(3);
    expect(observerB.getCurrentResult().data).toBe(3);

    unsubscribeB();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(getService().fetchCounts.get('a')).toBe(3);

    getService().destroy();
  });

  it('holds one lease for several observers of a query in the same UI client, at the smallest interval among them', async () => {
    const { getService, createClient } = createPollingClients();
    const { client, getCalls } = createClient();
    const slowObserver = createPollingObserver(client, 30_000);
    const fastObserver = createPollingObserver(client, 10_000);
    const unsubscribeSlow = slowObserver.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(30_000);

    expect(getService().fetchCounts.get('a')).toBe(2);

    const unsubscribeFast = fastObserver.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(30_000);

    expect(getService().fetchCounts.get('a')).toBe(5);

    unsubscribeFast();
    await vi.advanceTimersByTimeAsync(30_000);

    expect(getService().fetchCounts.get('a')).toBe(6);
    expect(
      getCalls('acquirePollingLease').map(([, options]) => options),
    ).toStrictEqual([
      // The slow observer is added, and its lease renewed once.
      { holderId: expect.any(String), interval: 30_000 },
      { holderId: expect.any(String), interval: 30_000 },
      // The fast observer is added, and the lease renewed three times.
      { holderId: expect.any(String), interval: 10_000 },
      { holderId: expect.any(String), interval: 10_000 },
      { holderId: expect.any(String), interval: 10_000 },
      { holderId: expect.any(String), interval: 10_000 },
      // The fast observer is removed, and the lease renewed once.
      { holderId: expect.any(String), interval: 30_000 },
      { holderId: expect.any(String), interval: 30_000 },
    ]);
    expect(getCalls('releasePollingLease')).toHaveLength(0);

    unsubscribeSlow();
    getService().destroy();
  });

  it('follows changes to the polling interval of an observer', async () => {
    const { getService, createClient } = createPollingClients();
    const { client, getCalls } = createClient();
    const observer = createPollingObserver(client, 30_000);
    const unsubscribe = observer.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(0);

    observer.setOptions({
      ...observer.options,
      meta: { [POLLING_INTERVAL_META_KEY]: 10_000 },
    });
    await vi.advanceTimersByTimeAsync(10_000);

    expect(getService().fetchCounts.get('a')).toBe(2);

    observer.setOptions({ ...observer.options, meta: {} });
    await vi.advanceTimersByTimeAsync(60_000);

    expect(getService().fetchCounts.get('a')).toBe(2);
    expect(getCalls('releasePollingLease')).toHaveLength(1);

    unsubscribe();
    getService().destroy();
  });

  it.each([
    ['is disabled', { enabled: false }],
    ['is disabled by a function', { enabled: (): boolean => false }],
    ['has no polling interval', { meta: undefined }],
    [
      'has a polling interval of 0',
      { meta: { [POLLING_INTERVAL_META_KEY]: 0 } },
    ],
    [
      'has an infinite polling interval',
      { meta: { [POLLING_INTERVAL_META_KEY]: Number.POSITIVE_INFINITY } },
    ],
    [
      'has a polling interval that is not a number',
      { meta: { [POLLING_INTERVAL_META_KEY]: '10000' } },
    ],
  ])(
    'does not ask for polling for an observer that %s',
    async (_description, options) => {
      const initialTimerCount = vi.getTimerCount();
      const { getService, createClient } = createPollingClients();
      const { client, getCalls } = createClient();
      const observer = createPollingObserver(client, 10_000, options);

      const unsubscribe = observer.subscribe(() => undefined);
      await vi.advanceTimersByTimeAsync(60_000);

      expect(getCalls('acquirePollingLease')).toHaveLength(0);
      expect([undefined, 1]).toContain(getService().fetchCounts.get('a'));

      unsubscribe();
      getService().destroy();
      client.clear();

      expect(vi.getTimerCount()).toBe(initialTimerCount);
    },
  );

  it('asks for polling for an observer that is enabled by a function', async () => {
    const { getService, createClient } = createPollingClients();
    const { client } = createClient();
    const observer = createPollingObserver(client, 10_000, {
      enabled: (): boolean => true,
    });

    const unsubscribe = observer.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(10_000);

    expect(getService().fetchCounts.get('a')).toBe(2);

    unsubscribe();
    getService().destroy();
  });

  it('lets the lease expire, which stops the polling, when the UI goes away without releasing it', async () => {
    const initialTimerCount = vi.getTimerCount();
    const { getService, createClient } = createPollingClients();
    const { client, getCalls, disappear } = createClient();
    const observer = createPollingObserver(client, 10_000);
    observer.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(10_000);

    expect(getService().fetchCounts.get('a')).toBe(2);

    // For example, the extension popup is closed: the observer is never
    // removed, and nothing more reaches the data service.
    disappear();
    await vi.advanceTimersByTimeAsync(20_000 + POLLING_LEASE_GRACE_PERIOD);

    // The lease was last renewed at 10 seconds, so the data service polled at
    // 20 and 30 seconds before it expired.
    expect(getService().fetchCounts.get('a')).toBe(4);

    await vi.advanceTimersByTimeAsync(60_000);

    expect(getService().fetchCounts.get('a')).toBe(4);
    expect(getCalls('releasePollingLease')).toHaveLength(0);

    client.clear();

    expect(vi.getTimerCount()).toBe(initialTimerCount);
  });

  it('keeps the polling going for a UI client that is still there when another one goes away', async () => {
    const { getService, createClient } = createPollingClients();
    const closedUI = createClient();
    const openUI = createClient();
    createPollingObserver(closedUI.client, 10_000).subscribe(() => undefined);
    const unsubscribe = createPollingObserver(openUI.client, 30_000).subscribe(
      () => undefined,
    );
    await vi.advanceTimersByTimeAsync(0);

    closedUI.disappear();
    await vi.advanceTimersByTimeAsync(120_000);

    // Polled every 10 seconds until the lease of the closed UI expired after
    // 25 seconds, then every 30 seconds for the open UI: at 10, 20, 55, 85 and
    // 115 seconds.
    expect(getService().fetchCounts.get('a')).toBe(6);

    unsubscribe();
    closedUI.client.clear();
    getService().destroy();
  });

  it('releases the lease when the query is removed from the UI client while it is observed', async () => {
    const initialTimerCount = vi.getTimerCount();
    const { getService, createClient } = createPollingClients();
    const { client, getCalls } = createClient();
    createPollingObserver(client, 10_000).subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(0);

    client.clear();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(getCalls('releasePollingLease')).toHaveLength(1);
    expect(getService().fetchCounts.get('a')).toBe(1);
    expect(vi.getTimerCount()).toBe(initialTimerCount);
  });

  it('gets the data service polling again after the data service restarts', async () => {
    const { getService, createClient, restartService } = createPollingClients();
    const { client, getCalls } = createClient();
    const observer = createPollingObserver(client, 10_000);
    const unsubscribe = observer.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(10_000);

    expect(getService().fetchCounts.get('a')).toBe(2);

    // For example, the extension's service worker is restarted while the UI
    // stays open. The new data service knows nothing of the lease.
    restartService();
    await vi.advanceTimersByTimeAsync(10_000);

    // The renewal found that the data service was not polling the query, so
    // the UI fetched it, which told the data service how to.
    expect(getCalls('getCount')).toHaveLength(2);
    expect(getService().fetchCounts.get('a')).toBe(1);

    await vi.advanceTimersByTimeAsync(20_000);

    expect(getService().fetchCounts.get('a')).toBe(3);
    expect(getCalls('getCount')).toHaveLength(2);

    unsubscribe();
    getService().destroy();
  });

  it('refetches from the UI once per interval if the data service does not support polling leases', async () => {
    const { getService, createClient, removeLeaseSupport } =
      createPollingClients();
    removeLeaseSupport();
    const { client, getCalls } = createClient();
    const observer = createPollingObserver(client, 10_000);
    const unsubscribe = observer.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(0);

    expect(getCalls('getCount')).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(30_000);

    // This is what `refetchInterval` did before polling leases: each tick asks
    // the data service, which answers from its cache until `staleTime` lapses.
    expect(getCalls('getCount')).toHaveLength(4);
    expect(getService().fetchCounts.get('a')).toBe(1);

    unsubscribe();
    await vi.advanceTimersByTimeAsync(30_000);

    expect(getCalls('getCount')).toHaveLength(4);

    getService().destroy();
  });

  it('refetches from the UI once per interval if the query key names a method that has no query of its own in the data service', async () => {
    const { getService, createClient } = createPollingClients();
    const { client, getCalls } = createClient();
    const observer = createPollingObserver(client, 10_000, {
      queryKey: ['CounterDataService:getDoubleCount', 'a'],
    });
    const unsubscribe = observer.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(30_000);

    expect(observer.getCurrentResult().data).toBe(2);
    expect(getCalls('getDoubleCount')).toHaveLength(4);
    expect(getService().fetchCounts.get('a')).toBe(1);

    unsubscribe();
    getService().destroy();
  });

  it('does not refetch from the UI if the observer is removed before the data service has answered', async () => {
    const { getService, createClient, removeLeaseSupport } =
      createPollingClients();
    removeLeaseSupport();
    const { client, getCalls } = createClient();
    const observer = createPollingObserver(client, 10_000, {
      refetchOnMount: false,
    });
    client.setQueryData(getCountQueryKey, 0);

    observer.subscribe(() => undefined)();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(getCalls('acquirePollingLease')).toHaveLength(1);
    expect(getCalls('getCount')).toHaveLength(0);

    getService().destroy();
  });

  it('stops renewing the lease while the UI is not focused, and picks polling back up once it is focused again', async () => {
    const { getService, createClient } = createPollingClients();
    const { client, getCalls } = createClient();
    const observer = createPollingObserver(client, 10_000, {
      refetchOnWindowFocus: false,
    });
    const unsubscribe = observer.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(10_000);

    focusManager.setFocused(false);
    await vi.advanceTimersByTimeAsync(60_000);

    // The lease was last renewed at 10 seconds, so the data service polled at
    // 20 and 30 seconds before it expired.
    expect(getCalls('acquirePollingLease')).toHaveLength(2);
    expect(getService().fetchCounts.get('a')).toBe(4);

    focusManager.setFocused(true);
    await vi.advanceTimersByTimeAsync(20_000);

    expect(getCalls('acquirePollingLease')).toHaveLength(4);
    expect(getService().fetchCounts.get('a')).toBe(5);

    unsubscribe();
    getService().destroy();
  });

  it('keeps renewing the lease while the UI is not focused if an observer asks for polling in the background', async () => {
    const { getService, createClient } = createPollingClients();
    const { client } = createClient();
    const observer = createPollingObserver(client, 10_000);
    const unsubscribe = observer.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    focusManager.setFocused(false);

    observer.setOptions({
      ...observer.options,
      refetchIntervalInBackground: true,
    });
    await vi.advanceTimersByTimeAsync(60_000);

    expect(getService().fetchCounts.get('a')).toBe(7);

    unsubscribe();
    getService().destroy();
  });

  it('carries on if the lease cannot be released', async () => {
    const { getService, createClient, removeLeaseSupport } =
      createPollingClients();
    const { client, getCalls } = createClient();
    const unsubscribe = createPollingObserver(client, 10_000).subscribe(
      () => undefined,
    );
    await vi.advanceTimersByTimeAsync(0);
    removeLeaseSupport();

    unsubscribe();
    await vi.advanceTimersByTimeAsync(0);

    expect(getCalls('releasePollingLease')).toHaveLength(1);

    getService().destroy();
  });

  it('ignores polling intervals on queries that do not belong to a data service', async () => {
    const initialTimerCount = vi.getTimerCount();
    const { getService, createClient } = createPollingClients();
    const { client, getCalls } = createClient();
    const observer = createPollingObserver(client, 10_000, {
      queryKey: ['OtherService:getCount', 'a'],
      queryFn: async () => 1,
    });

    const unsubscribe = observer.subscribe(() => undefined);
    await vi.advanceTimersByTimeAsync(10_000);

    expect(getCalls('acquirePollingLease')).toHaveLength(0);

    unsubscribe();
    getService().destroy();
    client.clear();

    expect(vi.getTimerCount()).toBe(initialTimerCount);
  });
});
