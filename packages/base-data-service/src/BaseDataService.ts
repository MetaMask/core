import {
  Messenger,
  ActionConstraint,
  EventConstraint,
  MessengerActions,
  MessengerEvents,
} from '@metamask/messenger';
import type {
  StorageServiceGetItemAction,
  StorageServiceRemoveItemAction,
  StorageServiceSetItemAction,
} from '@metamask/storage-service';
import { Struct } from '@metamask/superstruct';
import { Duration, inMilliseconds } from '@metamask/utils';
import type { Json } from '@metamask/utils';
import {
  DefaultError,
  DefaultOptions,
  DehydratedState,
  FetchQueryOptions,
  InfiniteData,
  InfiniteQueryPageParamsOptions,
  CancelOptions,
  InvalidateOptions,
  InvalidateQueryFilters,
  MutationOptions,
  OmitKeyof,
  Query,
  QueryClient,
  QueryClientConfig,
  QueryFilters,
  QueryFunction,
  WithRequired,
  dehydrate,
  hydrate,
  hashKey,
  MutationFunction,
} from '@tanstack/query-core';
import deepEqual from 'fast-deep-equal';
import { debounce, DebouncedFunc } from 'lodash-es';
import { v4 as uuidV4 } from 'uuid';

import {
  createServicePolicy,
  CreateServicePolicyOptions,
  ServicePolicy,
} from './createServicePolicy.js';
import { createModuleLogger, projectLogger } from './loggers.js';
import { processMutationResponse, processQueryResponse } from './utils.js';

const log = createModuleLogger(projectLogger, 'BaseDataService');

/**
 * Data service mutations and queries use the following format:
 * `['${ServiceName}:${ActionName}', ...params]`
 */
type Key = [string, ...Json[]] | readonly [string, ...Json[]];

/*
 * Data service queries use the following format:
 * `['${ServiceName}:${ActionName}', ...params]`
 */
export type QueryKey = Key;

/*
 * Data service mutations use the following format:
 * `['${ServiceName}:${ActionName}', ...params]`
 */
export type MutationKey = Key;

/**
 * The supertype of all messengers, scoped to a namespace.
 *
 * @template Namespace - The namespace for the messenger's own actions and
 * events.
 */
export type BaseMessenger<Namespace extends string> = Messenger<
  Namespace,
  ActionConstraint,
  EventConstraint,
  // Use `any` to allow any parent to be set. `any` is harmless in a type constraint anyway,
  // it's the one totally safe place to use it.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  any
>;

export type DataServiceGranularCacheUpdatedPayload = {
  objectType: 'query' | 'mutation';
} & (
  | { type: 'added' | 'updated'; state: DehydratedState }
  | {
      type: 'removed';
      state: null;
    }
);

export type DataServiceCacheUpdatedPayload =
  DataServiceGranularCacheUpdatedPayload & {
    hash: string;
  };

type CacheUpdatedType = DataServiceCacheUpdatedPayload['type'];

export type DataServiceInvalidateQueriesAction<ServiceName extends string> = {
  type: `${ServiceName}:invalidateQueries`;
  handler: BaseDataService<
    ServiceName,
    BaseMessenger<ServiceName>
  >['invalidateQueries'];
};

export type DataServiceActions<ServiceName extends string> =
  DataServiceInvalidateQueriesAction<ServiceName>;

type DataServiceAllowedActions =
  | StorageServiceGetItemAction
  | StorageServiceSetItemAction
  | StorageServiceRemoveItemAction;

export type DataServiceCacheUpdatedEvent<ServiceName extends string> = {
  type: `${ServiceName}:cacheUpdated`;
  payload: [DataServiceCacheUpdatedPayload];
};

export type DataServiceGranularCacheUpdatedEvent<ServiceName extends string> = {
  type: `${ServiceName}:cacheUpdated:${string}`;
  payload: [DataServiceGranularCacheUpdatedPayload];
};

export type DataServiceEvents<ServiceName extends string> =
  | DataServiceCacheUpdatedEvent<ServiceName>
  | DataServiceGranularCacheUpdatedEvent<ServiceName>;

/*
 * Defaults to apply to all data service queries if no default option specified.
 */
const QUERY_CLIENT_DEFAULTS: DefaultOptions = {
  queries: {
    retry: false,
    staleTime: inMilliseconds(1, Duration.Minute),
  },
  mutations: {
    retry: false,
  },
};

export const STORAGE_SERVICE_KEY = 'cache';

/**
 * Options for persistence configuration.
 */
export type PersistenceConfiguration = {
  /**
   * The maximum age before the cache is treated as expired in milliseconds.
   * This is relevant for rehydrating the state during initialization,
   * if the cached state is too old it will be discarded.
   */
  maxAge: number;
  /**
   * The number of milliseconds to wait before triggering persistence following a cache update.
   */
  writeDelay?: number;
  /**
   * The maximum number of milliseconds to wait between persistence writes.
   */
  maxWriteDelay?: number;
};

type PersistedCache = {
  state: DehydratedState;
  timestamp: number;
};

/**
 * Options for polling a query.
 */
export type PollingOptions = {
  /**
   * How often to refetch the query, in milliseconds. When several callers poll
   * the same query, it is refetched at the smallest interval among them.
   */
  interval: number;
};

/**
 * A handle held by a caller that is polling a query.
 */
export type PollingHandle = {
  /**
   * Release this caller's interest in the query. Polling stops once every
   * handle for the query has been stopped. Calling this more than once has no
   * further effect.
   */
  stop: () => void;
};

/**
 * The polling loop for a single query, shared by every caller polling it.
 */
type PollingLoop = {
  /**
   * The interval requested through each handle that has not been stopped.
   */
  readonly requestedIntervals: Map<PollingHandle, number>;
  /**
   * Refetch the query, ignoring `staleTime`.
   */
  readonly refetch: () => void;
  /**
   * The interval the timer is currently running at.
   */
  interval?: number;
  timer?: ReturnType<typeof setInterval>;
};

export class BaseDataService<
  ServiceName extends string,
  ServiceMessenger extends BaseMessenger<ServiceName>,
> {
  public readonly name: ServiceName;

  readonly #messenger: Messenger<
    ServiceName,
    DataServiceActions<ServiceName>,
    DataServiceEvents<ServiceName>
  >;

  readonly #externalMessenger: Messenger<
    ServiceName,
    DataServiceAllowedActions
  >;

  protected messenger: ServiceMessenger;

  readonly #policy: ServicePolicy;

  readonly #queryClient: QueryClient;

  readonly #queryCacheUnsubscribe: () => void;

  readonly #mutationCacheUnsubscribe: () => void;

  readonly #debouncedPersist?: DebouncedFunc<() => void>;

  readonly #persistenceConfig?: PersistenceConfiguration;

  /**
   * The running polling loops, keyed by query hash.
   */
  readonly #pollingLoops = new Map<string, PollingLoop>();

  /**
   * The refreshes requested through `refreshQueries` that have not started
   * fetching yet, by query. Further requests for a query that has an entry
   * here are served by that entry instead of scheduling another fetch.
   */
  readonly #pendingRefreshes: WeakMap<Query, Promise<void>> = new WeakMap();

  constructor({
    name,
    messenger,
    queryClientConfig = {},
    policyOptions,
    persistenceConfig,
  }: {
    name: ServiceName;
    messenger: DataServiceActions<ServiceName>['type'] extends
      | MessengerActions<ServiceMessenger>['type']
      | DataServiceAllowedActions['type']
      ? DataServiceEvents<ServiceName>['type'] extends MessengerEvents<ServiceMessenger>['type']
        ? ServiceMessenger
        : never
      : never;
    queryClientConfig?: QueryClientConfig;
    policyOptions?: CreateServicePolicyOptions;
    persistenceConfig?: PersistenceConfiguration;
  }) {
    this.name = name;

    // We store two narrowly-typed messengers alongside the generic public one:
    // - #messenger handles the service's own action registration and event publishing
    // - #externalMessenger handles calls to external actions
    // Splitting them avoids TypeScript issues with mixing template-literals with regular strings
    this.#messenger = messenger as unknown as Messenger<
      ServiceName,
      DataServiceActions<ServiceName>,
      DataServiceEvents<ServiceName>
    >;
    this.#externalMessenger = messenger as unknown as Messenger<
      ServiceName,
      DataServiceAllowedActions
    >;
    this.messenger = messenger;

    this.#queryClient = new QueryClient({
      ...queryClientConfig,
      defaultOptions: {
        queries: {
          ...QUERY_CLIENT_DEFAULTS.queries,
          ...queryClientConfig.defaultOptions?.queries,
        },
        mutations: {
          ...QUERY_CLIENT_DEFAULTS.mutations,
          ...queryClientConfig.defaultOptions?.mutations,
        },
      },
    });

    this.#persistenceConfig = persistenceConfig;

    this.#policy = createServicePolicy(policyOptions);

    this.#debouncedPersist =
      this.#persistenceConfig &&
      debounce(
        () => {
          this.#persistCache().catch(
            /* istanbul ignore next */
            (error) => this.#messenger.captureException?.(error),
          );
        },
        this.#persistenceConfig.writeDelay ??
          inMilliseconds(10, Duration.Second),
        {
          maxWait:
            this.#persistenceConfig.maxWriteDelay ??
            inMilliseconds(1, Duration.Minute),
        },
      );

    this.#queryCacheUnsubscribe = this.#queryClient
      .getQueryCache()
      .subscribe((event) => {
        log('Query cache event emitted', event);
        if (['added', 'updated', 'removed'].includes(event.type)) {
          this.#publishCacheUpdate(
            'query',
            event.type as CacheUpdatedType,
            event.query.queryHash,
          );

          this.#debouncedPersist?.();
        }
      });

    log('Subscribing to mutation cache');
    this.#mutationCacheUnsubscribe = this.#queryClient
      .getMutationCache()
      .subscribe((event) => {
        log('Mutation cache event emitted', event);
        if (
          ['added', 'updated', 'removed'].includes(event.type) &&
          event.mutation?.options.mutationKey !== undefined
        ) {
          const mutationHash = hashKey(event.mutation.options.mutationKey);
          this.#publishCacheUpdate(
            'mutation',
            event.type as CacheUpdatedType,
            mutationHash,
          );

          this.#debouncedPersist?.();
        }
      });

    this.#messenger.registerActionHandler(
      `${this.name}:invalidateQueries`,
      this.invalidateQueries.bind(this),
    );
  }

  /**
   * Fetch a query.
   *
   * @param options - The options defining the query. Keep in mind that `queryKey` and `queryFn` are required when using data services.
   * Additionally `retry` and `retryDelay` are not available, retries can be customized using the `servicePolicyOptions`.
   * @param options.queryFn - The query function.
   * @param options.responseStruct - An optional struct for validating the response of the query function.
   * @returns The query results.
   */
  protected async fetchQuery<
    TQueryFnData extends Json,
    TError = DefaultError,
    TDataStruct extends Struct<TQueryFnData> | undefined = undefined,
    TData = TDataStruct extends Struct<infer StructType>
      ? StructType
      : TQueryFnData,
    TQueryKey extends QueryKey = QueryKey,
  >({
    queryFn,
    responseStruct,
    ...options
  }: WithRequired<
    OmitKeyof<
      FetchQueryOptions<TQueryFnData, TError, TData, TQueryKey>,
      'retry' | 'retryDelay' | 'queryFn'
    >,
    'queryKey'
  > & {
    queryFn: QueryFunction<TQueryFnData, TQueryKey>;
    responseStruct?: TDataStruct;
  }): Promise<TData> {
    return this.#queryClient.fetchQuery({
      ...options,
      queryFn: async (context) => {
        const response = await this.#policy.execute(() => queryFn(context));
        return processQueryResponse(options.queryKey, response, responseStruct);
      },
    });
  }

  /**
   * Keep a query refreshed on an interval, until the returned handle is
   * stopped.
   *
   * The query is fetched when polling starts, unless the cache already holds
   * fresh data for it, and then refetched on every interval regardless of
   * `staleTime`. Each fetch goes through `fetchQuery`, so it uses the service
   * policy, validates the response and updates the cache (and therefore
   * publishes `:cacheUpdated`) in the same way. A failed fetch is recorded in
   * the cache and does not stop the polling.
   *
   * Polling is reference counted per query: callers polling the same query key
   * share one loop, which uses the query definition of the first caller, runs
   * at the smallest interval currently requested and stops when the last
   * handle is stopped. `destroy` stops all polling.
   *
   * @param options - The options defining the query, as taken by `fetchQuery`.
   * @param pollingOptions - The options for polling.
   * @param pollingOptions.interval - How often to refetch the query, in
   * milliseconds.
   * @returns A handle for stopping the polling.
   * @throws If the interval is not a positive, finite number.
   */
  protected startPolling<
    TQueryFnData extends Json,
    TError = DefaultError,
    TDataStruct extends Struct<TQueryFnData> | undefined = undefined,
    TData = TDataStruct extends Struct<infer StructType>
      ? StructType
      : TQueryFnData,
    TQueryKey extends QueryKey = QueryKey,
  >(
    options: WithRequired<
      OmitKeyof<
        FetchQueryOptions<TQueryFnData, TError, TData, TQueryKey>,
        'retry' | 'retryDelay' | 'queryFn'
      >,
      'queryKey'
    > & {
      queryFn: QueryFunction<TQueryFnData, TQueryKey>;
      responseStruct?: TDataStruct;
    },
    { interval }: PollingOptions,
  ): PollingHandle {
    if (!Number.isFinite(interval) || interval <= 0) {
      throw new Error(
        `Polling interval must be a positive, finite number of milliseconds, but received: ${interval}.`,
      );
    }

    const { queryHash } = this.#queryClient.defaultQueryOptions({
      queryKey: options.queryKey,
    });
    const existingLoop = this.#pollingLoops.get(queryHash);

    const poll = (fetchOptions: typeof options): void => {
      // The outcome is recorded in the query cache either way, and the next
      // interval fetches again, so a failure needs no handling here.
      this.fetchQuery(fetchOptions).catch((error) =>
        log('Polling fetch failed', queryHash, error),
      );
    };

    const loop: PollingLoop = existingLoop ?? {
      requestedIntervals: new Map(),
      refetch: () => poll({ ...options, staleTime: 0 }),
    };
    this.#pollingLoops.set(queryHash, loop);

    const handle: PollingHandle = {
      stop: () => {
        if (loop.requestedIntervals.delete(handle)) {
          this.#schedulePolling(queryHash, loop);
        }
      },
    };
    loop.requestedIntervals.set(handle, interval);
    this.#schedulePolling(queryHash, loop);

    if (!existingLoop) {
      poll(options);
    }

    return handle;
  }

  /**
   * Fetch a paginated query.
   *
   * @param options - The options defining the query. Keep in mind that `queryKey` and `queryFn` are required when using data services.
   * Additionally `retry` and `retryDelay` are not available, retries can be customized using the `servicePolicyOptions`.
   * @param options.responseStruct - An optional struct for validating the response of the query function.
   * @param pageParam - An optional page parameter.
   * @returns The query result, exclusively the requested page is returned.
   */
  protected async fetchInfiniteQuery<
    TQueryFnData extends Json,
    TError = DefaultError,
    TDataStruct extends Struct<TQueryFnData> | undefined = undefined,
    TData extends TQueryFnData = TDataStruct extends Struct<infer StructType>
      ? StructType
      : TQueryFnData,
    TQueryKey extends QueryKey = QueryKey,
    TPageParam extends Json = Json,
  >(
    {
      responseStruct,
      ...options
    }: WithRequired<
      OmitKeyof<
        FetchQueryOptions<
          TQueryFnData,
          TError,
          InfiniteData<TData, TPageParam>,
          TQueryKey,
          TPageParam
        >,
        'retry' | 'retryDelay' | 'queryFn' | 'initialPageParam'
      >,
      'queryKey'
    > &
      InfiniteQueryPageParamsOptions<TQueryFnData, TPageParam> & {
        queryFn: QueryFunction<TQueryFnData, TQueryKey, TPageParam>;
        responseStruct?: TDataStruct;
      },
    pageParam?: TPageParam,
  ): Promise<TData> {
    const cache = this.#queryClient.getQueryCache();

    const query = cache.find<
      TQueryFnData,
      TError,
      InfiniteData<TData, TPageParam>
    >({
      queryKey: options.queryKey,
    });

    if (!query?.state.data || !pageParam) {
      const result = await this.#queryClient.fetchInfiniteQuery({
        ...options,
        initialPageParam: pageParam ?? options.initialPageParam,
        queryFn: async (context) => {
          const response = await this.#policy.execute(async () =>
            options.queryFn({
              ...context,
              pageParam: context.meta?.pageParam ?? context.pageParam,
            }),
          );
          return processQueryResponse(
            options.queryKey,
            response,
            responseStruct,
          );
        },
      });

      return result.pages[0];
    }

    const { pages, pageParams } = query.state.data;
    const next = options.getNextPageParam(
      pages[pages.length - 1],
      pages,
      pageParams[pageParams.length - 1],
      pageParams,
    );

    const direction = deepEqual(pageParam, next) ? 'forward' : 'backward';

    const result = await query.fetch(
      { ...query.options, meta: { pageParam } },
      { meta: { fetchMore: { direction } } },
    );

    const pageIndex = result.pageParams.findIndex((param) =>
      deepEqual(param, pageParam),
    );

    return result.pages[pageIndex];
  }

  /**
   * Execute a mutation (e.g. a request that is expected to change server-side data).
   * Unlike `fetchQuery`, the request will not be cached or retried.
   *
   * @param options - The options defining the mutation. Keep in mind that `mutationKey` and `mutationFn` are required when using data services.
   * Additionally, `retry` and `retryDelay` are not available.
   * @param options.mutationFn - The mutation function.
   * @param options.responseStruct - An optional struct for validating the response of the mutation function.
   * @param options.globalId - A string which uniquely identifies this mutation
   * between the query client in this data service
   * and the one that `createUIQueryClient` in `@metamask/react-data-query` holds.
   * This global ID will be stored in the `meta` data of the created mutation
   * and included in `:cacheUpdated` payloads. Defaults to a UUID.
   * @returns The mutation results.
   */
  protected async executeMutation<
    TMutationFnData extends Json,
    TDataStruct extends Struct<TMutationFnData> | undefined = undefined,
    TData = TDataStruct extends Struct<infer StructType>
      ? StructType
      : TMutationFnData,
    TError = DefaultError,
    TOnMutateResult = unknown,
    TMutationKey extends MutationKey = MutationKey,
  >({
    mutationFn,
    responseStruct,
    globalId = uuidV4(),
    ...options
  }: OmitKeyof<
    MutationOptions<TData, TError, Record<never, never>, TOnMutateResult>,
    'retry' | 'retryDelay' | 'mutationKey' | 'mutationFn'
  > & {
    mutationKey: TMutationKey;
    mutationFn: MutationFunction<TMutationFnData, Record<never, never>>;
    responseStruct?: TDataStruct;
    globalId?: string;
  }): Promise<TData> {
    const mutationCache = this.#queryClient.getMutationCache();
    const mutation = mutationCache.build<
      TData,
      TError,
      Record<never, never>,
      TOnMutateResult
    >(this.#queryClient, {
      ...options,
      meta: {
        ...options.meta,
        globalId,
      },
      mutationFn: async (...args) => {
        // To guard against mutations being retried, we deliberately execute the
        // mutation function through the circuit breaker policy alone, rather
        // than through `this.#policy` (which is a combination of both a
        // circuit breaker policy and retry policy).
        const response = await this.#policy.circuitBreakerPolicy.execute(() =>
          mutationFn(...args),
        );
        // Type assertion: TypeScript is not able to unify the type that this
        // function returns with `TData` at compile-time. We can still typecheck
        // the arguments, though.
        return processMutationResponse(
          options.mutationKey,
          response,
          responseStruct,
        ) as TData;
      },
    });
    // We purposely pass an empty set of variables because this method is
    // intended to be used internally by the data service, not end users, and
    // the data service has full control of `mutationFn` anyway.
    return await mutation.execute({});
  }

  /**
   * Invalidate queries serviced by this data service.
   *
   * @param filters - Optional filter for selecting specific queries.
   * @param options - Additional optional options for query invalidations.
   * @returns Nothing.
   */
  async invalidateQueries(
    filters?: InvalidateQueryFilters<QueryKey>,
    options?: InvalidateOptions,
  ): Promise<void> {
    return this.#queryClient.invalidateQueries(filters, options);
  }

  /**
   * Cancel in-flight queries serviced by this data service.
   *
   * Use this in your subclass if you need to abort a concurrent fetch before
   * starting a forced refresh (e.g. `Cache-Control: no-cache` reads), so a
   * slower non-fresh request cannot overwrite the result.
   *
   * @param filters - Optional filter for selecting specific queries.
   * @param cancelOptions - Optional options for cancelling the queries.
   * @returns Nothing.
   */
  protected async cancelQueries(
    filters?: QueryFilters<QueryKey>,
    cancelOptions?: CancelOptions,
  ): Promise<void> {
    await this.#queryClient.cancelQueries(filters, cancelOptions);
  }

  /**
   * Refetch queries that are already in the cache of this data service because
   * they are known to be out of date.
   *
   * Use this in your subclass to react to a signal that arrives in the
   * background (e.g. a WebSocket message saying that the data has changed).
   * Unlike `invalidateQueries`, which only marks these queries as stale, this
   * fetches them right away, regardless of `staleTime`. The fetch uses the
   * query function, service policy and response validation that the query was
   * last fetched with, and the result is published through `:cacheUpdated`
   * like any other fetch.
   *
   * - Queries that are not in the cache are not created.
   * - If a fetch for a matching query is already in flight, its result may
   * predate the signal, so one more fetch runs once it has settled. Calling
   * this again before that fetch has started does not add another one.
   * - A query that has been restored from persisted data and has not been
   * fetched since has no query function to run. It is marked as stale
   * instead, so that the next request for it fetches.
   * - Paginated queries refetch all of the pages they hold.
   * - Each fetch restarts the `gcTime` of the query, so a query that keeps
   * being refreshed stays in the cache even if nothing requests it anymore.
   *
   * @param filters - Optional filter for selecting specific queries.
   * @returns A promise that resolves once the matching queries have been
   * refetched. It does not reject if a fetch fails; the failure is recorded in
   * the state of the query, as it is published through `:cacheUpdated`.
   */
  protected async refreshQueries(
    filters?: QueryFilters<QueryKey>,
  ): Promise<void> {
    const queries = this.#queryClient.getQueryCache().findAll(filters);

    await Promise.all(queries.map((query) => this.#refreshQuery(query)));
  }

  /**
   * Initialize the service, rehydrating the cache with persisted data if possible.
   */
  init(): void {
    this.#loadCache().catch(
      /* istanbul ignore next */
      (error) => this.#messenger.captureException?.(error),
    );
  }

  /**
   * Prepares the service for garbage collection. This should be extended
   * by any subclasses to clean up any additional connections or events.
   */
  destroy(): void {
    for (const loop of this.#pollingLoops.values()) {
      // Emptying the loop turns any handle still held by a caller into a no-op.
      loop.requestedIntervals.clear();
      clearInterval(loop.timer);
    }
    this.#pollingLoops.clear();
    this.#debouncedPersist?.cancel();
    this.#queryCacheUnsubscribe();
    this.#mutationCacheUnsubscribe();
    // `QueryClient.clear()` clears both caches, but `MutationCache.clear()`
    // only drops its references to mutations without clearing their pending
    // garbage-collection timers. We destroy each mutation first so those timers
    // are cleared and do not keep the process alive.
    for (const mutation of this.#queryClient.getMutationCache().getAll()) {
      mutation.destroy();
    }
    this.#queryClient.clear();
    this.messenger.clearSubscriptions();
    this.messenger.clearActions();
  }

  /**
   * Bring the timer of a polling loop in line with the intervals currently
   * requested for it: stop the loop if no handle is left, or restart the timer
   * if the smallest requested interval changed.
   *
   * This is the only place that starts or stops a polling timer.
   *
   * @param queryHash - The hash of the query being polled.
   * @param loop - The polling loop for that query.
   */
  #schedulePolling(queryHash: string, loop: PollingLoop): void {
    if (loop.requestedIntervals.size === 0) {
      clearInterval(loop.timer);
      this.#pollingLoops.delete(queryHash);
      return;
    }

    const interval = Math.min(...loop.requestedIntervals.values());

    if (interval === loop.interval) {
      return;
    }

    clearInterval(loop.timer);
    loop.interval = interval;
    loop.timer = setInterval(loop.refetch, interval);
  }

  /**
   * Refetch a query, waiting for any fetch that is already in flight to settle
   * first.
   *
   * @param query - The query to refetch.
   * @returns A promise that resolves once the query has been refetched.
   */
  async #refreshQuery(query: Query): Promise<void> {
    if (!query.options.queryFn) {
      // The query was rehydrated and has not been fetched since, so there is
      // nothing to execute. Fetching it anyway would put it in an error state.
      query.invalidate();
      return;
    }

    const pendingRefresh = this.#pendingRefreshes.get(query);

    if (pendingRefresh) {
      await pendingRefresh;
      return;
    }

    const refresh = (async (): Promise<void> => {
      try {
        // TanStack Query hands out the promise of the in-flight fetch to
        // anything that tries to fetch in the meantime, and that fetch may
        // have read data that predates this refresh. Hence we wait for it to
        // settle and then fetch again.
        await query.promise;
      } catch {
        // The outcome of that fetch is the concern of whoever started it.
      }

      // From here on a new refresh has to schedule a fetch of its own, as the
      // one below is about to start.
      this.#pendingRefreshes.delete(query);

      if (this.#queryClient.getQueryCache().get(query.queryHash) !== query) {
        // The query was removed in the meantime (e.g. the service was
        // destroyed), so nothing is interested in it anymore.
        return;
      }

      try {
        await query.fetch(getRefreshOptions(query));
      } catch (error) {
        log('Failed to refresh query', query.queryHash, error);
      }
    })();

    this.#pendingRefreshes.set(query, refresh);

    await refresh;
  }

  /**
   * Publish `cacheUpdated` events when the query or mutation cache is updated.
   *
   * @param objectType - The type of object updated ("query" or "mutation").
   * @param eventType - What happened to the query or mutation ("added" or "updated").
   * @param hash - The hash of the query or mutation.
   */
  #publishCacheUpdate(
    objectType: 'query' | 'mutation',
    eventType: CacheUpdatedType,
    hash: string,
  ): void {
    const state =
      eventType === 'added' || eventType === 'updated'
        ? dehydrate(this.#queryClient, {
            shouldDehydrateQuery: (query) =>
              objectType === 'query' && query.queryHash === hash,
            shouldDehydrateMutation: (mutation) =>
              objectType === 'mutation' &&
              mutation.options.mutationKey !== undefined &&
              hashKey(mutation.options.mutationKey) === hash,
          })
        : null;

    this.#messenger.publish(
      `${this.name}:cacheUpdated` as const,
      {
        type: eventType,
        objectType,
        hash,
        state,
      } as DataServiceCacheUpdatedPayload,
    );
    this.#messenger.publish(
      `${this.name}:cacheUpdated:${hash}` as const,
      {
        type: eventType,
        objectType,
        state,
      } as DataServiceGranularCacheUpdatedPayload,
    );
  }

  /**
   * Persist the query client cache using the StorageService, if the cache is not empty.
   *
   * @returns Nothing.
   */
  async #persistCache(): Promise<void> {
    const state = dehydrate(this.#queryClient, {
      // This is the default, but we specify it to be explicit.
      shouldDehydrateQuery: (query) => query.state.status === 'success',
    });

    if (state.queries.length === 0 && state.mutations.length === 0) {
      await this.#externalMessenger.call(
        'StorageService:removeItem',
        this.name,
        STORAGE_SERVICE_KEY,
      );
      return;
    }

    const cache: PersistedCache = {
      timestamp: Date.now(),
      state,
    };

    await this.#externalMessenger.call(
      'StorageService:setItem',
      this.name,
      STORAGE_SERVICE_KEY,
      cache as unknown as Json,
    );
  }

  /**
   * Load the query client cache from the StorageService, if persistence is configured
   * and the persisted cache is not expired.
   *
   * @returns Nothing.
   */
  async #loadCache(): Promise<void> {
    if (!this.#persistenceConfig) {
      return;
    }

    const { result: untypedCache } = await this.#externalMessenger.call(
      'StorageService:getItem',
      this.name,
      STORAGE_SERVICE_KEY,
    );

    if (!untypedCache) {
      return;
    }

    const cache = untypedCache as unknown as PersistedCache;

    if (Date.now() - cache.timestamp >= this.#persistenceConfig.maxAge) {
      await this.#externalMessenger.call(
        'StorageService:removeItem',
        this.name,
        STORAGE_SERVICE_KEY,
      );
      return;
    }

    hydrate(this.#queryClient, cache.state);
  }
}

/**
 * Get the options to refetch a query with.
 *
 * `fetchInfiniteQuery` leaves the page it last fetched in the `meta` of the
 * query, where it takes precedence over the page that TanStack Query asks
 * for. This drops it so that each page is refetched with its own parameter.
 *
 * @param query - The query that is about to be refetched.
 * @returns The options to fetch with, or `undefined` to use the options that
 * the query already has.
 */
function getRefreshOptions(query: Query): Query['options'] | undefined {
  const { meta } = query.options;

  if (meta === undefined || !('pageParam' in meta)) {
    return undefined;
  }

  const { pageParam: _pageParam, ...remainingMeta } = meta;

  return { ...query.options, meta: remainingMeta };
}
