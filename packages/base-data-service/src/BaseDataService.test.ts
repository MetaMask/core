import {
  MOCK_ANY_NAMESPACE,
  Messenger,
  MessengerActions,
  MockAnyNamespace,
} from '@metamask/messenger';
import {
  StorageServiceGetItemAction,
  StorageServiceRemoveItemAction,
  StorageServiceSetItemAction,
} from '@metamask/storage-service';
import { number } from '@metamask/superstruct';
import { CancelledError, hashKey, QueryClient } from '@tanstack/query-core';
import type { QueryState } from '@tanstack/query-core';
import { BrokenCircuitError, ConstantBackoff } from 'cockatiel';
import nock from 'nock';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import {
  ExampleDataService,
  ExampleMessenger,
  serviceName,
} from '../tests/ExampleDataService.js';
import {
  mockAddFollowerRequest,
  mockAssets,
  mockCreateDataDeletionTaskRequest,
  mockTransactionsPage1,
  mockTransactionsPage2,
  mockTransactionsPage3,
  TRANSACTIONS_PAGE_2_CURSOR,
  TRANSACTIONS_PAGE_3_CURSOR,
} from '../tests/mocks.js';
import { BaseDataService, STORAGE_SERVICE_KEY } from './BaseDataService.js';
import type {
  DataServiceActions,
  DataServiceEvents,
  PollingGate,
  PollingHandle,
} from './BaseDataService.js';

const TEST_ADDRESS = '0x4bbeEB066eD09B7AEd07bF39EEe0460DFa261520';

const MOCK_ASSETS = [
  'eip155:1/slip44:60',
  'bip122:000000000019d6689c085ae165831e93/slip44:0',
  'eip155:1/erc20:0x6b175474e89094c44da98b954eedeac495271d0f',
];

type RootMessenger = Messenger<
  MockAnyNamespace,
  | StorageServiceGetItemAction
  | StorageServiceSetItemAction
  | StorageServiceRemoveItemAction,
  never
>;

const pollingServiceName = 'PollingDataService';

type PollingMessenger = Messenger<
  typeof pollingServiceName,
  DataServiceActions<typeof pollingServiceName>,
  DataServiceEvents<typeof pollingServiceName>
>;

/**
 * A data service which exposes `startPolling` with a caller-supplied query
 * function, so that tests can count and control each fetch.
 */
class PollingDataService extends BaseDataService<
  typeof pollingServiceName,
  PollingMessenger
> {
  constructor(messenger: PollingMessenger) {
    super({
      name: pollingServiceName,
      messenger,
      policyOptions: {
        maxRetries: 2,
        maxConsecutiveFailures: 30,
        backoff: new ConstantBackoff(0),
      },
    });
  }

  async getValue(queryFn: () => Promise<number>, id = 'a'): Promise<number> {
    return await this.fetchQuery({
      queryKey: [`${this.name}:getValue`, id],
      queryFn,
    });
  }

  pollValue(
    queryFn: () => Promise<number>,
    interval: number,
    id = 'a',
  ): PollingHandle {
    return this.startPolling(
      {
        queryKey: [`${this.name}:getValue`, id],
        queryFn,
        responseStruct: number(),
      },
      { interval },
    );
  }
}

const POLLING_QUERY_HASH = hashKey([`${pollingServiceName}:getValue`, 'a']);

/**
 * Extra time to advance the fake timers by so that the retries of a failed
 * poll, which the service policy schedules with timers, have all run.
 */
const RETRY_ALLOWANCE = 100;

describe('BaseDataService', () => {
  beforeAll(() => {
    vi.useFakeTimers({ toNotFake: ['nextTick', 'setImmediate'] });
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    mockAssets();
    mockTransactionsPage1();
    mockTransactionsPage2();
    mockTransactionsPage3();
  });

  it('handles basic queries', async () => {
    const messenger = createServiceMessenger();
    const service = new ExampleDataService(messenger);

    expect(await service.getAssets(MOCK_ASSETS)).toStrictEqual([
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
  });

  it('handles paginated queries', async () => {
    const messenger = createServiceMessenger();
    const service = new ExampleDataService(messenger);

    const page1 = await service.getActivity(TEST_ADDRESS);

    expect(page1.data).toHaveLength(3);

    const page2 = await service.getActivity(TEST_ADDRESS, {
      after: page1.pageInfo.endCursor,
    });

    expect(page2.data).toHaveLength(3);

    expect(page2.data).not.toStrictEqual(page1.data);
  });

  it('handles paginated queries starting at a specific page', async () => {
    const messenger = createServiceMessenger();
    const service = new ExampleDataService(messenger);

    const page2 = await service.getActivity(TEST_ADDRESS, {
      after: TRANSACTIONS_PAGE_2_CURSOR,
    });

    expect(page2.data).toHaveLength(3);

    const page3 = await service.getActivity(TEST_ADDRESS, {
      after: page2.pageInfo.endCursor,
    });

    expect(page3.data).toHaveLength(3);

    expect(page3.data).not.toStrictEqual(page2.data);
  });

  it('handles backwards queries starting at a specific page', async () => {
    const messenger = createServiceMessenger();
    const service = new ExampleDataService(messenger);

    const page3 = await service.getActivity(TEST_ADDRESS, {
      after: TRANSACTIONS_PAGE_3_CURSOR,
    });

    expect(page3.data).toHaveLength(3);

    const page2 = await service.getActivity(TEST_ADDRESS, {
      before: page3.pageInfo.startCursor,
    });

    expect(page2.data).toHaveLength(3);
    expect(page2.data).not.toStrictEqual(page3.data);
  });

  it('handles mutations that validate responses', async () => {
    mockAddFollowerRequest();
    const messenger = createServiceMessenger();
    const service = new ExampleDataService(messenger);

    expect(await service.addFollower('1')).toStrictEqual({
      followed: [
        {
          profileId: '550e8400-e29b-41d4-a716-446655440000',
          address: '0x1234567890abcdef1234567890abcdef12345678',
          name: 'TraderAlice',
          imageUrl: 'https://example.com/avatar.png',
        },
      ],
    });
  });

  it('handles mutations that do not validate responses', async () => {
    mockCreateDataDeletionTaskRequest();
    const messenger = createServiceMessenger();
    const service = new ExampleDataService(messenger);

    expect(await service.createDataDeletionTask('1', '2')).toStrictEqual({
      status: 'ok',
      regulateId: '99999',
    });
  });

  it('never retries mutations', async () => {
    mockAddFollowerRequest({
      mockReply: { status: 504 },
    });
    mockAddFollowerRequest();
    const messenger = createServiceMessenger();
    const service = new ExampleDataService(messenger);

    await expect(service.addFollower('1')).rejects.toThrow('Mutation failed');
    expect(await service.addFollower('1')).toStrictEqual({
      followed: [
        {
          profileId: '550e8400-e29b-41d4-a716-446655440000',
          address: '0x1234567890abcdef1234567890abcdef12345678',
          name: 'TraderAlice',
          imageUrl: 'https://example.com/avatar.png',
        },
      ],
    });
  });

  it('emits `:cacheUpdated` events when query cache entry is added', async () => {
    const messenger = createServiceMessenger();
    const publishSpy = vi.spyOn(messenger, 'publish');
    const service = new ExampleDataService(messenger);

    await service.getAssets(MOCK_ASSETS);

    const queryKey = ['ExampleDataService:getAssets', MOCK_ASSETS];
    const hash = hashKey(queryKey);
    const expectedState = {
      mutations: [],
      queries: [
        expect.objectContaining({
          state: expect.objectContaining({
            status: 'pending',
          }),
        }),
      ],
    };

    expect(publishSpy).toHaveBeenNthCalledWith(
      1,
      `ExampleDataService:cacheUpdated`,
      {
        objectType: 'query',
        type: 'added',
        hash,
        state: expectedState,
      },
    );

    expect(publishSpy).toHaveBeenNthCalledWith(
      2,
      `ExampleDataService:cacheUpdated:${hash}`,
      {
        objectType: 'query',
        type: 'added',
        state: expectedState,
      },
    );
  });

  it('emits `:cacheUpdated` events when mutation cache entry is added', async () => {
    mockAddFollowerRequest();
    const messenger = createServiceMessenger();
    const service = new ExampleDataService(messenger);
    const publishSpy = vi.spyOn(messenger, 'publish');

    await service.addFollower('1');

    const hash = hashKey(['ExampleDataService:addFollower', '1']);
    const expectedState = {
      queries: [],
      mutations: [
        expect.objectContaining({
          state: expect.objectContaining({
            status: 'idle',
          }),
        }),
      ],
    };

    expect(publishSpy).toHaveBeenNthCalledWith(
      1,
      `ExampleDataService:cacheUpdated`,
      {
        objectType: 'mutation',
        type: 'added',
        hash,
        state: expectedState,
      },
    );

    expect(publishSpy).toHaveBeenNthCalledWith(
      2,
      `ExampleDataService:cacheUpdated:${hash}`,
      {
        objectType: 'mutation',
        type: 'added',
        state: expectedState,
      },
    );
  });

  it('emits `:cacheUpdated` events when query cache is updated', async () => {
    const messenger = createServiceMessenger();
    const service = new ExampleDataService(messenger);

    const publishSpy = vi.spyOn(messenger, 'publish');

    await service.getAssets(MOCK_ASSETS);

    const queryKey = ['ExampleDataService:getAssets', MOCK_ASSETS];

    const hash = hashKey(queryKey);
    const expectedState = {
      mutations: [],
      queries: [
        expect.objectContaining({
          state: expect.objectContaining({
            status: 'success',
            data: [
              {
                assetId:
                  'eip155:1/erc20:0x6b175474e89094c44da98b954eedeac495271d0f',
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
            ],
          }),
        }),
      ],
    };

    expect(publishSpy).toHaveBeenNthCalledWith(
      5,
      `ExampleDataService:cacheUpdated`,
      {
        objectType: 'query',
        type: 'updated',
        hash,
        state: expectedState,
      },
    );

    expect(publishSpy).toHaveBeenNthCalledWith(
      6,
      `ExampleDataService:cacheUpdated:${hash}`,
      {
        objectType: 'query',
        type: 'updated',
        state: expectedState,
      },
    );
  });

  it('emits `:cacheUpdated` events when mutation cache is updated (filling in the global ID if missing)', async () => {
    mockAddFollowerRequest();
    const messenger = createServiceMessenger();
    const service = new ExampleDataService(messenger);
    const publishSpy = vi.spyOn(messenger, 'publish');

    await service.addFollower('1');

    const hash = hashKey(['ExampleDataService:addFollower', '1']);
    const expectedState = {
      queries: [],
      mutations: [
        expect.objectContaining({
          meta: {
            globalId: expect.any(String),
          },
          state: expect.objectContaining({
            status: 'success',
            data: {
              followed: [
                {
                  profileId: '550e8400-e29b-41d4-a716-446655440000',
                  address: '0x1234567890abcdef1234567890abcdef12345678',
                  name: 'TraderAlice',
                  imageUrl: 'https://example.com/avatar.png',
                },
              ],
            },
          }),
        }),
      ],
    };

    expect(publishSpy).toHaveBeenNthCalledWith(
      5,
      `ExampleDataService:cacheUpdated`,
      {
        objectType: 'mutation',
        type: 'updated',
        hash,
        state: expectedState,
      },
    );

    expect(publishSpy).toHaveBeenNthCalledWith(
      6,
      `ExampleDataService:cacheUpdated:${hash}`,
      {
        objectType: 'mutation',
        type: 'updated',
        state: expectedState,
      },
    );
  });

  it('emits `:cacheUpdated` events when query cache entry is removed', async () => {
    const messenger = createServiceMessenger();
    const service = new ExampleDataService(messenger);

    const publishSpy = vi.spyOn(messenger, 'publish');

    await service.getAssets(MOCK_ASSETS);

    // Wait for GC
    vi.runAllTimers();

    const queryKey = ['ExampleDataService:getAssets', MOCK_ASSETS];

    const hash = hashKey(queryKey);

    expect(publishSpy).toHaveBeenNthCalledWith(
      7,
      `ExampleDataService:cacheUpdated`,
      {
        objectType: 'query',
        type: 'removed',
        hash,
        state: null,
      },
    );

    expect(publishSpy).toHaveBeenNthCalledWith(
      8,
      `ExampleDataService:cacheUpdated:${hash}`,
      {
        objectType: 'query',
        type: 'removed',
        state: null,
      },
    );
  });

  it('emits `:cacheUpdated` events when mutation cache entry is removed', async () => {
    mockAddFollowerRequest();
    const messenger = createServiceMessenger();
    const service = new ExampleDataService(messenger);
    const publishSpy = vi.spyOn(messenger, 'publish');

    await service.addFollower('1');
    // Wait for GC
    vi.runAllTimers();

    const hash = hashKey(['ExampleDataService:addFollower', '1']);
    expect(publishSpy).toHaveBeenCalledTimes(8);
    expect(publishSpy).toHaveBeenNthCalledWith(
      7,
      `ExampleDataService:cacheUpdated`,
      {
        objectType: 'mutation',
        type: 'removed',
        hash,
        state: null,
      },
    );

    expect(publishSpy).toHaveBeenNthCalledWith(
      7,
      `ExampleDataService:cacheUpdated`,
      {
        objectType: 'mutation',
        type: 'removed',
        hash,
        state: null,
      },
    );

    expect(publishSpy).toHaveBeenNthCalledWith(
      8,
      `ExampleDataService:cacheUpdated:${hash}`,
      {
        objectType: 'mutation',
        type: 'removed',
        state: null,
      },
    );
  });

  it('includes the provided `globalId` for a mutation in `:cacheUpdated` payloads', async () => {
    mockAddFollowerRequest();
    const messenger = createServiceMessenger();
    const service = new ExampleDataService(messenger);
    const publishSpy = vi.spyOn(messenger, 'publish');

    await service.addFollower('1', 'global-id');

    const hash = hashKey(['ExampleDataService:addFollower', '1']);
    expect(publishSpy).toHaveBeenCalledWith(
      `ExampleDataService:cacheUpdated:${hash}`,
      expect.objectContaining({
        state: expect.objectContaining({
          mutations: [
            expect.objectContaining({
              meta: { globalId: 'global-id' },
            }),
          ],
        }),
      }),
    );
  });

  it('does not emit events after being destroyed', async () => {
    mockAddFollowerRequest();
    const messenger = createServiceMessenger();
    const service = new ExampleDataService(messenger);
    const publishSpy = vi.spyOn(messenger, 'publish');

    service.destroy();

    await service.getAssets(MOCK_ASSETS);
    await service.addFollower('1');

    expect(publishSpy).toHaveBeenCalledTimes(0);
  });

  it('clears pending mutation garbage-collection timers when destroyed', async () => {
    mockAddFollowerRequest();
    const messenger = createServiceMessenger();
    const service = new ExampleDataService(messenger);
    const timerCountBeforeMutation = vi.getTimerCount();
    await service.addFollower('1');

    service.destroy();

    expect(vi.getTimerCount()).toBe(timerCountBeforeMutation);
  });

  it('invalidates queries when requested', async () => {
    const messenger = createServiceMessenger();
    const service = new ExampleDataService(messenger);
    const publishSpy = vi.spyOn(messenger, 'publish');

    await service.getAssets(MOCK_ASSETS);

    expect(publishSpy).toHaveBeenCalledTimes(6);

    await service.invalidateQueries({
      queryKey: ['ExampleDataService:getAssets', MOCK_ASSETS],
    });

    expect(publishSpy).toHaveBeenCalledTimes(8);
  });

  it('cancels in-flight queries when requested', async () => {
    const messenger = createServiceMessenger();
    const service = new ExampleDataService(messenger);
    // The refresh that follows the cancellation makes a second request.
    mockAssets();

    // The rejection is captured up front so that it is handled as soon as the
    // cancellation happens.
    const cancelledRequest = service
      .getAssets(MOCK_ASSETS)
      .catch((error: unknown) => error);
    const refreshedAssets = await service.refreshAssets(MOCK_ASSETS);

    expect(await cancelledRequest).toBeInstanceOf(CancelledError);
    expect(refreshedAssets).toStrictEqual([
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
  });

  it('forwards cancel options when cancelling in-flight queries', async () => {
    const messenger = createServiceMessenger();
    const service = new ExampleDataService(messenger);
    const cancelSpy = vi.spyOn(QueryClient.prototype, 'cancelQueries');
    mockAssets();

    const cancelledRequest = service
      .getAssets(MOCK_ASSETS)
      .catch((error: unknown) => error);
    await service.refreshAssets(MOCK_ASSETS, { silent: true });

    expect(cancelSpy).toHaveBeenCalledWith(
      { queryKey: ['ExampleDataService:getAssets', MOCK_ASSETS] },
      { silent: true },
    );
    expect(await cancelledRequest).toBeInstanceOf(CancelledError);
    cancelSpy.mockRestore();
  });

  describe('polling', () => {
    it('fetches when polling starts and then on every interval, regardless of `staleTime`', async () => {
      const service = new PollingDataService(createPollingMessenger());
      const queryFn = vi.fn().mockResolvedValue(1);

      // The interval is shorter than the default `staleTime` of 1 minute.
      service.pollValue(queryFn, 10_000);
      await vi.advanceTimersByTimeAsync(0);

      expect(queryFn).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(9_999);

      expect(queryFn).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(1);

      expect(queryFn).toHaveBeenCalledTimes(2);

      await vi.advanceTimersByTimeAsync(30_000);

      expect(queryFn).toHaveBeenCalledTimes(5);

      service.destroy();
    });

    it('does not fetch when polling starts if the cached data is still fresh', async () => {
      const service = new PollingDataService(createPollingMessenger());
      const queryFn = vi.fn().mockResolvedValue(1);
      await service.getValue(queryFn);

      service.pollValue(queryFn, 10_000);
      await vi.advanceTimersByTimeAsync(0);

      expect(queryFn).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(10_000);

      expect(queryFn).toHaveBeenCalledTimes(2);

      service.destroy();
    });

    it('keeps answering `fetchQuery` from the cache between polls', async () => {
      const service = new PollingDataService(createPollingMessenger());
      const queryFn = vi.fn().mockResolvedValue(1);
      service.pollValue(queryFn, 10_000);
      await vi.advanceTimersByTimeAsync(15_000);

      expect(queryFn).toHaveBeenCalledTimes(2);
      expect(await service.getValue(queryFn)).toBe(1);
      expect(queryFn).toHaveBeenCalledTimes(2);

      service.destroy();
    });

    it('emits `:cacheUpdated` events with the fetched data on every poll', async () => {
      const messenger = createPollingMessenger();
      const service = new PollingDataService(messenger);
      const publishedStates = recordPublishedQueryStates(messenger);
      const getPublishedData = (): unknown[] =>
        publishedStates.filter(isSettledSuccess).map((state) => state.data);
      const queryFn = vi
        .fn()
        .mockResolvedValueOnce(1)
        .mockResolvedValueOnce(2)
        .mockResolvedValueOnce(3);

      service.pollValue(queryFn, 10_000);
      await vi.advanceTimersByTimeAsync(0);

      expect(getPublishedData()).toStrictEqual([1]);

      await vi.advanceTimersByTimeAsync(10_000);

      expect(getPublishedData()).toStrictEqual([1, 2]);

      await vi.advanceTimersByTimeAsync(10_000);

      expect(getPublishedData()).toStrictEqual([1, 2, 3]);

      service.destroy();
    });

    it('keeps polling after a fetch fails, and records the error in the cache', async () => {
      const messenger = createPollingMessenger();
      const service = new PollingDataService(messenger);
      const publishedStates = recordPublishedQueryStates(messenger);
      const getLastPublishedState = (): unknown => publishedStates.at(-1);
      const queryFn = vi.fn().mockResolvedValueOnce(1);

      service.pollValue(queryFn, 10_000);
      await vi.advanceTimersByTimeAsync(0);

      expect(getLastPublishedState()).toMatchObject({
        status: 'success',
        data: 1,
      });

      // The service policy allows 2 retries, so each failed poll calls the
      // query function 3 times.
      queryFn.mockRejectedValue(new Error('Request failed.'));
      await vi.advanceTimersByTimeAsync(10_000 + RETRY_ALLOWANCE);

      expect(queryFn).toHaveBeenCalledTimes(4);
      expect(getLastPublishedState()).toMatchObject({
        status: 'error',
        data: 1,
        error: new Error('Request failed.'),
      });

      await vi.advanceTimersByTimeAsync(10_000);

      expect(queryFn).toHaveBeenCalledTimes(7);

      queryFn.mockResolvedValue(2);
      await vi.advanceTimersByTimeAsync(10_000);

      expect(queryFn).toHaveBeenCalledTimes(8);
      expect(getLastPublishedState()).toMatchObject({
        status: 'success',
        data: 2,
        error: null,
      });

      service.destroy();
    });

    it('keeps polling when the first fetch fails', async () => {
      const service = new PollingDataService(createPollingMessenger());
      const queryFn = vi.fn().mockRejectedValue(new Error('Request failed.'));

      service.pollValue(queryFn, 10_000);
      await vi.advanceTimersByTimeAsync(RETRY_ALLOWANCE);

      expect(queryFn).toHaveBeenCalledTimes(3);

      queryFn.mockResolvedValue(1);
      await vi.advanceTimersByTimeAsync(10_000);

      expect(queryFn).toHaveBeenCalledTimes(4);
      expect(await service.getValue(queryFn)).toBe(1);

      service.destroy();
    });

    it('retries a failed poll using the service policy', async () => {
      const service = new PollingDataService(createPollingMessenger());
      const queryFn = vi.fn().mockResolvedValueOnce(1);
      service.pollValue(queryFn, 10_000);
      await vi.advanceTimersByTimeAsync(0);

      queryFn
        .mockRejectedValueOnce(new Error('Request failed.'))
        .mockRejectedValueOnce(new Error('Request failed.'))
        .mockResolvedValueOnce(2);
      await vi.advanceTimersByTimeAsync(10_000 + RETRY_ALLOWANCE);

      expect(queryFn).toHaveBeenCalledTimes(4);
      expect(await service.getValue(queryFn)).toBe(2);

      service.destroy();
    });

    it('validates polled responses using the response struct', async () => {
      const messenger = createPollingMessenger();
      const service = new PollingDataService(messenger);
      const publishedStates = recordPublishedQueryStates(messenger);
      const queryFn = vi.fn().mockResolvedValueOnce(1);
      service.pollValue(queryFn, 10_000);
      await vi.advanceTimersByTimeAsync(0);

      queryFn.mockResolvedValueOnce('not a number');
      await vi.advanceTimersByTimeAsync(10_000);

      expect(publishedStates.at(-1)).toMatchObject({
        status: 'error',
        data: 1,
        error: new Error(
          'Query function for "PollingDataService:getValue" returned an unexpected response: Expected a number, but received: "not a number".',
        ),
      });

      service.destroy();
    });

    it('shares one polling loop between callers polling the same query, until the last one stops', async () => {
      const initialTimerCount = vi.getTimerCount();
      const service = new PollingDataService(createPollingMessenger());
      const queryFn = vi.fn().mockResolvedValue(1);

      const handle1 = service.pollValue(queryFn, 10_000);
      const handle2 = service.pollValue(queryFn, 10_000);
      await vi.advanceTimersByTimeAsync(10_000);

      expect(queryFn).toHaveBeenCalledTimes(2);

      handle1.stop();
      await vi.advanceTimersByTimeAsync(10_000);

      expect(queryFn).toHaveBeenCalledTimes(3);

      handle2.stop();
      await vi.advanceTimersByTimeAsync(30_000);

      expect(queryFn).toHaveBeenCalledTimes(3);
      expect(vi.getTimerCount()).toBe(initialTimerCount);
    });

    it('ignores repeated calls to `stop` on the same handle', async () => {
      const service = new PollingDataService(createPollingMessenger());
      const queryFn = vi.fn().mockResolvedValue(1);
      const handle1 = service.pollValue(queryFn, 10_000);
      service.pollValue(queryFn, 10_000);
      await vi.advanceTimersByTimeAsync(0);

      handle1.stop();
      handle1.stop();
      await vi.advanceTimersByTimeAsync(10_000);

      expect(queryFn).toHaveBeenCalledTimes(2);

      service.destroy();
    });

    it('polls at the smallest interval currently requested for a query', async () => {
      const initialTimerCount = vi.getTimerCount();
      const service = new PollingDataService(createPollingMessenger());
      const queryFn = vi.fn().mockResolvedValue(1);

      const slowHandle = service.pollValue(queryFn, 30_000);
      await vi.advanceTimersByTimeAsync(30_000);

      expect(queryFn).toHaveBeenCalledTimes(2);

      const fastHandle = service.pollValue(queryFn, 10_000);
      await vi.advanceTimersByTimeAsync(30_000);

      expect(queryFn).toHaveBeenCalledTimes(5);

      // A caller asking for a longer interval does not slow the loop down.
      const slowestHandle = service.pollValue(queryFn, 60_000);
      await vi.advanceTimersByTimeAsync(30_000);

      expect(queryFn).toHaveBeenCalledTimes(8);

      slowestHandle.stop();
      await vi.advanceTimersByTimeAsync(30_000);

      expect(queryFn).toHaveBeenCalledTimes(11);

      fastHandle.stop();
      await vi.advanceTimersByTimeAsync(30_000);

      expect(queryFn).toHaveBeenCalledTimes(12);

      slowHandle.stop();

      expect(vi.getTimerCount()).toBe(initialTimerCount);
    });

    it('polls different queries independently', async () => {
      const service = new PollingDataService(createPollingMessenger());
      const queryFnA = vi.fn().mockResolvedValue(1);
      const queryFnB = vi.fn().mockResolvedValue(2);

      const handleA = service.pollValue(queryFnA, 10_000, 'a');
      service.pollValue(queryFnB, 30_000, 'b');
      await vi.advanceTimersByTimeAsync(30_000);

      expect(queryFnA).toHaveBeenCalledTimes(4);
      expect(queryFnB).toHaveBeenCalledTimes(2);

      handleA.stop();
      await vi.advanceTimersByTimeAsync(30_000);

      expect(queryFnA).toHaveBeenCalledTimes(4);
      expect(queryFnB).toHaveBeenCalledTimes(3);

      service.destroy();
    });

    it('stops all polling when destroyed', async () => {
      const initialTimerCount = vi.getTimerCount();
      const service = new PollingDataService(createPollingMessenger());
      const queryFnA = vi.fn().mockResolvedValue(1);
      const queryFnB = vi.fn().mockResolvedValue(2);
      const handleA = service.pollValue(queryFnA, 10_000, 'a');
      service.pollValue(queryFnB, 30_000, 'b');
      await vi.advanceTimersByTimeAsync(0);

      service.destroy();

      expect(vi.getTimerCount()).toBe(initialTimerCount);

      // Stopping a handle after the service was destroyed is harmless.
      handleA.stop();
      await vi.advanceTimersByTimeAsync(60_000);

      expect(queryFnA).toHaveBeenCalledTimes(1);
      expect(queryFnB).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(initialTimerCount);
    });

    it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
      'throws if the interval is %s',
      (interval) => {
        const initialTimerCount = vi.getTimerCount();
        const service = new PollingDataService(createPollingMessenger());
        const queryFn = vi.fn().mockResolvedValue(1);

        expect(() => service.pollValue(queryFn, interval)).toThrow(
          `Polling interval must be a positive, finite number of milliseconds, but received: ${interval}.`,
        );
        expect(queryFn).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(initialTimerCount);
      },
    );

    it('polls a query defined by a data service method', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      mockAssets();
      const service = new ExampleDataService(createServiceMessenger());
      expect(await service.getAssets(MOCK_ASSETS)).toHaveLength(3);

      // `getAssets` uses a `staleTime` of 1 day.
      const handle = service.pollAssets(MOCK_ASSETS, 10_000);
      await vi.advanceTimersByTimeAsync(10_000);
      await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));

      handle.stop();
      service.destroy();
    });

    describe('when a polling gate is set', () => {
      it('runs no timer and makes no fetch while the gate disallows polling, then fetches and polls once it allows it', async () => {
        const initialTimerCount = vi.getTimerCount();
        const service = new PollingDataService(createPollingMessenger());
        const gate = createTestPollingGate({ isPollingAllowed: false });
        service.setPollingGate(gate);
        const queryFn = vi.fn().mockResolvedValue(1);

        service.pollValue(queryFn, 10_000);

        expect(vi.getTimerCount()).toBe(initialTimerCount);

        await vi.advanceTimersByTimeAsync(60_000);

        expect(queryFn).not.toHaveBeenCalled();

        gate.setPollingAllowed(true);
        await vi.advanceTimersByTimeAsync(0);

        expect(queryFn).toHaveBeenCalledTimes(1);

        await vi.advanceTimersByTimeAsync(9_999);

        expect(queryFn).toHaveBeenCalledTimes(1);

        await vi.advanceTimersByTimeAsync(1);

        expect(queryFn).toHaveBeenCalledTimes(2);

        service.destroy();
      });

      it('pauses polling that is already running when the gate stops allowing it, and resumes it when the gate allows it again', async () => {
        const service = new PollingDataService(createPollingMessenger());
        const gate = createTestPollingGate({ isPollingAllowed: true });
        service.setPollingGate(gate);
        const queryFn = vi.fn().mockResolvedValue(1);
        service.pollValue(queryFn, 10_000);
        await vi.advanceTimersByTimeAsync(25_000);

        expect(queryFn).toHaveBeenCalledTimes(3);

        const timerCountWhilePolling = vi.getTimerCount();
        gate.setPollingAllowed(false);

        expect(vi.getTimerCount()).toBe(timerCountWhilePolling - 1);

        // Long enough for the data to become stale.
        await vi.advanceTimersByTimeAsync(120_000);

        expect(queryFn).toHaveBeenCalledTimes(3);

        gate.setPollingAllowed(true);
        await vi.advanceTimersByTimeAsync(0);

        expect(queryFn).toHaveBeenCalledTimes(4);

        // The interval is counted from the moment polling resumed.
        await vi.advanceTimersByTimeAsync(9_999);

        expect(queryFn).toHaveBeenCalledTimes(4);

        await vi.advanceTimersByTimeAsync(1);

        expect(queryFn).toHaveBeenCalledTimes(5);

        service.destroy();
      });

      it('does not fetch when polling resumes if the cached data is still fresh, but still polls at the interval', async () => {
        const service = new PollingDataService(createPollingMessenger());
        const gate = createTestPollingGate({ isPollingAllowed: true });
        service.setPollingGate(gate);
        const queryFn = vi.fn().mockResolvedValue(1);
        service.pollValue(queryFn, 10_000);
        await vi.advanceTimersByTimeAsync(0);

        gate.setPollingAllowed(false);
        // Shorter than the default `staleTime` of 1 minute.
        await vi.advanceTimersByTimeAsync(30_000);
        gate.setPollingAllowed(true);
        await vi.advanceTimersByTimeAsync(0);

        expect(queryFn).toHaveBeenCalledTimes(1);

        await vi.advanceTimersByTimeAsync(10_000);

        expect(queryFn).toHaveBeenCalledTimes(2);

        service.destroy();
      });

      it('pauses polling that is already running if the gate disallows polling when it is set', async () => {
        const service = new PollingDataService(createPollingMessenger());
        const queryFn = vi.fn().mockResolvedValue(1);
        service.pollValue(queryFn, 10_000);
        await vi.advanceTimersByTimeAsync(0);

        const timerCountWhilePolling = vi.getTimerCount();
        service.setPollingGate(
          createTestPollingGate({ isPollingAllowed: false }),
        );

        expect(vi.getTimerCount()).toBe(timerCountWhilePolling - 1);

        await vi.advanceTimersByTimeAsync(60_000);

        expect(queryFn).toHaveBeenCalledTimes(1);

        service.destroy();
      });

      it('does not hold back `fetchQuery` while polling is paused', async () => {
        const service = new PollingDataService(createPollingMessenger());
        service.setPollingGate(
          createTestPollingGate({ isPollingAllowed: false }),
        );
        const queryFn = vi.fn().mockResolvedValue(1);
        service.pollValue(queryFn, 10_000);

        expect(await service.getValue(queryFn)).toBe(1);
        expect(queryFn).toHaveBeenCalledTimes(1);

        await vi.advanceTimersByTimeAsync(30_000);

        expect(queryFn).toHaveBeenCalledTimes(1);

        service.destroy();
      });

      it('does not resume polling for a query whose handles were all stopped while polling was paused', async () => {
        const service = new PollingDataService(createPollingMessenger());
        const gate = createTestPollingGate({ isPollingAllowed: true });
        service.setPollingGate(gate);
        const queryFnA = vi.fn().mockResolvedValue(1);
        const queryFnB = vi.fn().mockResolvedValue(2);
        const handleA = service.pollValue(queryFnA, 10_000, 'a');
        const handleB = service.pollValue(queryFnB, 10_000, 'b');
        await vi.advanceTimersByTimeAsync(0);

        gate.setPollingAllowed(false);
        handleA.stop();
        await vi.advanceTimersByTimeAsync(120_000);
        gate.setPollingAllowed(true);
        await vi.advanceTimersByTimeAsync(10_000);

        expect(queryFnA).toHaveBeenCalledTimes(1);
        expect(queryFnB).toHaveBeenCalledTimes(3);

        // The timer for the query that is still polled is the only one left.
        const timerCountWhilePolling = vi.getTimerCount();
        handleB.stop();

        expect(vi.getTimerCount()).toBe(timerCountWhilePolling - 1);

        service.destroy();

        expect(vi.getTimerCount()).toBe(timerCountWhilePolling - 1);
      });

      it('resumes at the smallest interval requested by the handles held when polling resumes', async () => {
        const service = new PollingDataService(createPollingMessenger());
        const gate = createTestPollingGate({ isPollingAllowed: true });
        service.setPollingGate(gate);
        const queryFn = vi.fn().mockResolvedValue(1);
        const fastHandle = service.pollValue(queryFn, 10_000);
        await vi.advanceTimersByTimeAsync(0);

        gate.setPollingAllowed(false);
        service.pollValue(queryFn, 30_000);
        const fastestHandle = service.pollValue(queryFn, 5_000);
        fastHandle.stop();
        fastestHandle.stop();
        gate.setPollingAllowed(true);
        await vi.advanceTimersByTimeAsync(60_000);

        // The data is fresh when polling resumes, so the only fetches are
        // those of the 30 second interval.
        expect(queryFn).toHaveBeenCalledTimes(3);

        service.destroy();
      });

      it('ignores a notification from the gate if whether polling is allowed did not change', async () => {
        const service = new PollingDataService(createPollingMessenger());
        const gate = createTestPollingGate({ isPollingAllowed: true });
        service.setPollingGate(gate);
        const queryFn = vi.fn().mockResolvedValue(1);
        service.pollValue(queryFn, 10_000);
        await vi.advanceTimersByTimeAsync(5_000);

        gate.notify();
        await vi.advanceTimersByTimeAsync(5_000);

        // The notification neither fetched nor restarted the interval.
        expect(queryFn).toHaveBeenCalledTimes(2);

        const timerCountWhilePolling = vi.getTimerCount();
        gate.setPollingAllowed(false);
        gate.notify();

        expect(vi.getTimerCount()).toBe(timerCountWhilePolling - 1);

        await vi.advanceTimersByTimeAsync(60_000);

        expect(queryFn).toHaveBeenCalledTimes(2);

        service.destroy();
      });

      it('pauses and resumes every service that shares the gate', async () => {
        const serviceA = new PollingDataService(createPollingMessenger());
        const serviceB = new PollingDataService(createPollingMessenger());
        const gate = createTestPollingGate({ isPollingAllowed: false });
        serviceA.setPollingGate(gate);
        serviceB.setPollingGate(gate);
        const queryFnA = vi.fn().mockResolvedValue(1);
        const queryFnB = vi.fn().mockResolvedValue(2);
        serviceA.pollValue(queryFnA, 10_000);
        serviceB.pollValue(queryFnB, 10_000);
        await vi.advanceTimersByTimeAsync(10_000);

        expect(queryFnA).not.toHaveBeenCalled();
        expect(queryFnB).not.toHaveBeenCalled();

        gate.setPollingAllowed(true);
        await vi.advanceTimersByTimeAsync(10_000);

        expect(queryFnA).toHaveBeenCalledTimes(2);
        expect(queryFnB).toHaveBeenCalledTimes(2);

        serviceA.destroy();
        serviceB.destroy();
      });

      it('follows only the gate that was set last', async () => {
        const service = new PollingDataService(createPollingMessenger());
        const firstGate = createTestPollingGate({ isPollingAllowed: false });
        const secondGate = createTestPollingGate({ isPollingAllowed: true });
        const queryFn = vi.fn().mockResolvedValue(1);
        service.setPollingGate(firstGate);
        service.pollValue(queryFn, 10_000);
        await vi.advanceTimersByTimeAsync(10_000);

        expect(queryFn).not.toHaveBeenCalled();

        service.setPollingGate(secondGate);
        await vi.advanceTimersByTimeAsync(10_000);

        expect(firstGate.getListenerCount()).toBe(0);
        expect(secondGate.getListenerCount()).toBe(1);
        expect(queryFn).toHaveBeenCalledTimes(2);

        firstGate.notify();
        await vi.advanceTimersByTimeAsync(10_000);

        expect(queryFn).toHaveBeenCalledTimes(3);

        service.destroy();
      });

      it('stops listening to the gate when destroyed', async () => {
        const initialTimerCount = vi.getTimerCount();
        const service = new PollingDataService(createPollingMessenger());
        const gate = createTestPollingGate({ isPollingAllowed: false });
        service.setPollingGate(gate);
        const queryFn = vi.fn().mockResolvedValue(1);
        service.pollValue(queryFn, 10_000);

        service.destroy();

        expect(gate.getListenerCount()).toBe(0);

        gate.setPollingAllowed(true);

        expect(vi.getTimerCount()).toBe(initialTimerCount);

        await vi.advanceTimersByTimeAsync(60_000);

        expect(queryFn).not.toHaveBeenCalled();
      });
    });
  });

  describe('validation', () => {
    beforeAll(() => {
      vi.useRealTimers();
    });

    afterAll(() => {
      vi.useFakeTimers({ toNotFake: ['nextTick', 'setImmediate'] });
    });

    beforeEach(() => {
      nock.cleanAll();
    });

    it('throws when query response fails struct validation', async () => {
      const messenger = createServiceMessenger();
      const service = new ExampleDataService(messenger);

      mockAssets({ status: 200, body: { foo: 'bar' } });

      await expect(service.getAssets(MOCK_ASSETS)).rejects.toThrow(
        'Query function for "ExampleDataService:getAssets" returned an unexpected response: Expected an array value, but received: [object Object].',
      );

      service.destroy();
    });

    it('throws when mutation response fails struct validation', async () => {
      const messenger = createServiceMessenger();
      const service = new ExampleDataService(messenger);

      mockAddFollowerRequest({
        mockReply: {
          status: 200,
          body: { foo: 'bar' },
        },
      });

      await expect(service.addFollower('1')).rejects.toThrow(
        'Mutation function for "ExampleDataService:addFollower" returned an unexpected response: At path: followed -- Expected an array value, but received: undefined.',
      );

      service.destroy();
    });
  });

  describe('service policy', () => {
    beforeAll(() => {
      vi.useRealTimers();
    });

    afterAll(() => {
      vi.useFakeTimers({ toNotFake: ['nextTick', 'setImmediate'] });
    });

    beforeEach(() => {
      nock.cleanAll();
    });

    it('retries failed queries using the service policy', async () => {
      const messenger = createServiceMessenger();
      const service = new ExampleDataService(messenger);

      mockAssets({ status: 500 });
      mockAssets({ status: 500 });
      mockAssets();

      const result = await service.getAssets(MOCK_ASSETS);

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

    it('throws after exhausting service policy retries', async () => {
      const messenger = createServiceMessenger();
      const service = new ExampleDataService(messenger);

      mockAssets({ status: 500, body: { error: 'internal server error' } });
      mockAssets({ status: 500, body: { error: 'internal server error' } });
      mockAssets({ status: 500, body: { error: 'internal server error' } });

      await expect(service.getAssets(MOCK_ASSETS)).rejects.toThrow(
        'Query failed with status code: 500.',
      );

      service.destroy();
    });

    it('breaks the circuit after consecutive failures', async () => {
      const messenger = createServiceMessenger();
      const service = new ExampleDataService(messenger);

      mockAssets({ status: 500, body: { error: 'internal server error' } });
      mockAssets({ status: 500, body: { error: 'internal server error' } });
      mockAssets({ status: 500, body: { error: 'internal server error' } });

      await expect(service.getAssets(MOCK_ASSETS)).rejects.toThrow(
        'Query failed with status code: 500.',
      );

      await expect(service.getAssets(MOCK_ASSETS)).rejects.toThrow(
        BrokenCircuitError,
      );

      service.destroy();
    });
  });

  describe('persistence', () => {
    it('persists the cache using the StorageService', async () => {
      const setItem = vi.fn();
      const rootMessenger = createRootMessenger({
        actionHandlers: {
          'StorageService:setItem': setItem,
        },
      });
      const messenger = createServiceMessenger(rootMessenger);
      const service = new ExampleDataService(messenger);

      mockAssets();

      await service.getAssets(MOCK_ASSETS);

      vi.runAllTimers();

      expect(setItem).toHaveBeenCalledWith(serviceName, STORAGE_SERVICE_KEY, {
        state: {
          queries: [
            {
              dehydratedAt: expect.any(Number),
              queryHash:
                '["ExampleDataService:getAssets",["eip155:1/slip44:60","bip122:000000000019d6689c085ae165831e93/slip44:0","eip155:1/erc20:0x6b175474e89094c44da98b954eedeac495271d0f"]]',
              queryKey: [
                'ExampleDataService:getAssets',
                [
                  'eip155:1/slip44:60',
                  'bip122:000000000019d6689c085ae165831e93/slip44:0',
                  'eip155:1/erc20:0x6b175474e89094c44da98b954eedeac495271d0f',
                ],
              ],
              state: {
                data: [
                  {
                    assetId:
                      'eip155:1/erc20:0x6b175474e89094c44da98b954eedeac495271d0f',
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
                ],
                dataUpdateCount: 1,
                dataUpdatedAt: expect.any(Number),
                error: null,
                errorUpdateCount: 0,
                errorUpdatedAt: 0,
                fetchFailureCount: 0,
                fetchFailureReason: null,
                fetchMeta: null,
                fetchStatus: 'idle',
                isInvalidated: false,
                status: 'success',
              },
            },
          ],
          mutations: [],
        },
        timestamp: expect.any(Number),
      });
    });

    it('rehydrates the cache using the StorageService', async () => {
      const getItem = vi.fn().mockResolvedValue({
        result: {
          state: {
            queries: [
              {
                queryHash:
                  '["ExampleDataService:getAssets",["eip155:1/slip44:60","bip122:000000000019d6689c085ae165831e93/slip44:0","eip155:1/erc20:0x6b175474e89094c44da98b954eedeac495271d0f"]]',
                queryKey: [
                  'ExampleDataService:getAssets',
                  [
                    'eip155:1/slip44:60',
                    'bip122:000000000019d6689c085ae165831e93/slip44:0',
                    'eip155:1/erc20:0x6b175474e89094c44da98b954eedeac495271d0f',
                  ],
                ],
                state: {
                  data: [
                    {
                      assetId:
                        'eip155:1/erc20:0x6b175474e89094c44da98b954eedeac495271d0f',
                      decimals: 18,
                      name: 'Dai Stablecoin',
                      symbol: 'DAI',
                    },
                    {
                      assetId:
                        'bip122:000000000019d6689c085ae165831e93/slip44:0',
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
                  ],
                  dataUpdateCount: 1,
                  dataUpdatedAt: Date.now(),
                  error: null,
                  errorUpdateCount: 0,
                  errorUpdatedAt: 0,
                  fetchFailureCount: 0,
                  fetchFailureReason: null,
                  fetchMeta: null,
                  fetchStatus: 'idle',
                  isInvalidated: false,
                  status: 'success',
                },
              },
            ],
            mutations: [],
          },
          timestamp: Date.now(),
        },
      });
      const rootMessenger = createRootMessenger({
        actionHandlers: {
          'StorageService:getItem': getItem,
        },
      });
      const messenger = createServiceMessenger(rootMessenger);
      const service = new ExampleDataService(messenger);

      service.init();
      await messenger.waitUntil('ExampleDataService:cacheUpdated');

      mockAssets({ status: 500 });

      const result = await service.getAssets(MOCK_ASSETS);

      expect(result).toHaveLength(3);

      expect(getItem).toHaveBeenCalledWith(serviceName, STORAGE_SERVICE_KEY);
    });

    it('discards the cache if it has expired', async () => {
      const getItem = vi.fn().mockResolvedValue({
        result: {
          state: {
            queries: [],
            mutations: [],
          },
          timestamp: 1783516587702,
        },
      });
      const removeItem = vi.fn();
      const rootMessenger = createRootMessenger({
        actionHandlers: {
          'StorageService:getItem': getItem,
          'StorageService:removeItem': removeItem,
        },
      });
      const messenger = createServiceMessenger(rootMessenger);
      const publishSpy = vi.spyOn(messenger, 'publish');
      const service = new ExampleDataService(messenger);
      service.init();

      expect(getItem).toHaveBeenCalledWith(serviceName, STORAGE_SERVICE_KEY);

      expect(publishSpy).not.toHaveBeenCalled();

      await Promise.resolve();

      expect(removeItem).toHaveBeenCalledWith(serviceName, STORAGE_SERVICE_KEY);
    });

    it('removes the persisted cache from the StorageService if the cache is empty', async () => {
      const removeItem = vi.fn();
      const rootMessenger = createRootMessenger({
        actionHandlers: {
          'StorageService:removeItem': removeItem,
        },
      });
      const messenger = createServiceMessenger(rootMessenger);
      const service = new ExampleDataService(messenger);

      mockAssets();

      await service.getAssets(MOCK_ASSETS);

      // Wait for GC
      vi.runAllTimers();

      expect(removeItem).toHaveBeenCalledWith(serviceName, STORAGE_SERVICE_KEY);
    });

    it('skips persisting cache if persistConfig is not set', async () => {
      const setItem = vi.fn();
      const rootMessenger = createRootMessenger({
        actionHandlers: {
          'StorageService:setItem': setItem,
        },
      });
      const messenger = createServiceMessenger(rootMessenger);
      const service = new ExampleDataService(messenger, {});

      mockAssets();

      await service.getAssets(MOCK_ASSETS);

      vi.runAllTimers();

      expect(setItem).not.toHaveBeenCalled();
    });

    it('skips rehydrating cache if persistConfig is not set', async () => {
      const getItem = vi.fn();
      const rootMessenger = createRootMessenger({
        actionHandlers: {
          'StorageService:getItem': getItem,
        },
      });
      const messenger = createServiceMessenger(rootMessenger);
      const service = new ExampleDataService(messenger, {});

      service.init();

      expect(getItem).not.toHaveBeenCalled();
    });

    it('ignores rehydration if the StorageService fails', async () => {
      const getItem = vi.fn().mockResolvedValue({
        error: new Error('Failed to retrieve item.'),
      });
      const rootMessenger = createRootMessenger({
        actionHandlers: {
          'StorageService:getItem': getItem,
        },
      });
      const messenger = createServiceMessenger(rootMessenger);
      const publishSpy = vi.spyOn(messenger, 'publish');
      const service = new ExampleDataService(messenger);
      service.init();

      expect(getItem).toHaveBeenCalledWith(serviceName, STORAGE_SERVICE_KEY);

      expect(publishSpy).not.toHaveBeenCalled();
    });
  });
});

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

/**
 * Create a PollingDataService messenger.
 *
 * @returns The PollingDataService messenger.
 */
function createPollingMessenger(): PollingMessenger {
  return new Messenger({ namespace: pollingServiceName });
}

/**
 * Create a polling gate whose answer can be changed by the test.
 *
 * @param args - The arguments to this function.
 * @param args.isPollingAllowed - Whether the gate allows polling at first.
 * @returns The gate, along with `setPollingAllowed` to change its answer and
 * notify listeners, `notify` to notify listeners without changing its answer,
 * and `getListenerCount` to count the listeners currently registered.
 */
function createTestPollingGate({
  isPollingAllowed,
}: {
  isPollingAllowed: boolean;
}): PollingGate & {
  setPollingAllowed: (isAllowed: boolean) => void;
  notify: () => void;
  getListenerCount: () => number;
} {
  let isAllowed = isPollingAllowed;
  const listeners = new Set<() => void>();
  const notify = (): void => listeners.forEach((listener) => listener());
  return {
    isPollingAllowed: () => isAllowed,
    subscribe: (listener): (() => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setPollingAllowed: (newIsAllowed): void => {
      isAllowed = newIsAllowed;
      notify();
    },
    notify,
    getListenerCount: () => listeners.size,
  };
}

/**
 * Record the state of the polled query each time the PollingDataService
 * publishes it through `:cacheUpdated`.
 *
 * @param messenger - The PollingDataService messenger.
 * @returns An array that each published query state is appended to.
 */
function recordPublishedQueryStates(messenger: PollingMessenger): QueryState[] {
  const states: QueryState[] = [];
  messenger.subscribe(
    `${pollingServiceName}:cacheUpdated:${POLLING_QUERY_HASH}`,
    (payload) => {
      if (payload.state) {
        states.push(payload.state.queries[0].state);
      }
    },
  );
  return states;
}

/**
 * Check whether a query state is the outcome of a successful fetch, as opposed
 * to a fetch that is still in flight.
 *
 * @param state - The query state.
 * @returns Whether the query has succeeded and is no longer fetching.
 */
function isSettledSuccess(state: QueryState): boolean {
  return state.status === 'success' && state.fetchStatus === 'idle';
}
