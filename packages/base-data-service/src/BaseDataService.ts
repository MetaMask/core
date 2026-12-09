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

export type DataServiceAcquirePollingLeaseAction<ServiceName extends string> = {
  type: `${ServiceName}:acquirePollingLease`;
  handler: BaseDataService<
    ServiceName,
    BaseMessenger<ServiceName>
  >['acquirePollingLease'];
};

export type DataServiceReleasePollingLeaseAction<ServiceName extends string> = {
  type: `${ServiceName}:releasePollingLease`;
  handler: BaseDataService<
    ServiceName,
    BaseMessenger<ServiceName>
  >['releasePollingLease'];
};

/**
 * The actions that every data service registers so that a caller which cannot
 * hold a `PollingHandle`, such as a UI query client in another process, can
 * keep a query polled.
 *
 * These are registered by `BaseDataService` whether or not the messenger type
 * of the service lists them, so they are kept apart from `DataServiceActions`.
 */
export type DataServicePollingLeaseActions<ServiceName extends string> =
  | DataServiceAcquirePollingLeaseAction<ServiceName>
  | DataServiceReleasePollingLeaseAction<ServiceName>;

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
 * Options for leasing the polling of a query.
 */
export type PollingLeaseOptions = {
  /**
   * Identifies the caller holding the lease, for example one UI query client.
   * A holder has at most one lease per query.
   */
  holderId: string;
  /**
   * How often to refetch the query, in milliseconds. This also sets how long
   * the lease lasts; see `acquirePollingLease`.
   */
  interval: number;
};

/**
 * What a data service reports when a polling lease is acquired or renewed.
 */
export type PollingLeaseStatus = {
  /**
   * Whether the service is polling the query. This is `false` while the
   * service has not seen the definition of the query, which it learns when the
   * query is fetched through the service.
   */
  polling: boolean;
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
   * Refetch the query, ignoring `staleTime`. Does nothing while the definition
   * of the query is unknown.
   */
  readonly refetch: () => void;
  /**
   * Fetches the query, ignoring `staleTime`, using the definition it was last
   * fetched with. Unset until the query is fetched through the service while
   * this loop exists.
   */
  fetchFresh?: () => void;
  /**
   * The interval the timer is currently running at.
   */
  interval?: number;
  timer?: ReturnType<typeof setInterval>;
};

/**
 * A lease on the polling of a query, held by a caller that cannot hold a
 * `PollingHandle`.
 */
type PollingLease = {
  readonly handle: PollingHandle;
  readonly loop: PollingLoop;
  readonly interval: number;
  /**
   * The timer that releases the lease unless it is renewed first.
   */
  expiryTimer?: ReturnType<typeof setTimeout>;
};

/**
 * How long past two polling intervals a polling lease lasts, in milliseconds.
 * A holder renews its lease once per interval, so a lease survives one missed
 * renewal plus this allowance for late timers and slow transports.
 */
export const POLLING_LEASE_GRACE_PERIOD = inMilliseconds(5, Duration.Second);

/**
 * The longest delay that `setTimeout` supports, in milliseconds.
 */
const MAX_TIMER_DELAY = 2 ** 31 - 1;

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
   * The polling leases that have not been released or expired, keyed by holder
   * and query hash.
   */
  readonly #pollingLeases = new Map<string, PollingLease>();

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
    // The polling lease actions are registered whether or not the messenger
    // type of the service lists them, so that every data service supports
    // them. Each needs its own narrowly-typed messenger for the same reason as
    // above.
    (
      messenger as unknown as Messenger<
        ServiceName,
        DataServiceAcquirePollingLeaseAction<ServiceName>
      >
    ).registerActionHandler(
      `${this.name}:acquirePollingLease`,
      this.acquirePollingLease.bind(this),
    );
    (
      messenger as unknown as Messenger<
        ServiceName,
        DataServiceReleasePollingLeaseAction<ServiceName>
      >
    ).registerActionHandler(
      `${this.name}:releasePollingLease`,
      this.releasePollingLease.bind(this),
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
    const loop =
      this.#pollingLoops.size > 0
        ? this.#pollingLoops.get(this.#hashQueryKey(options.queryKey))
        : undefined;

    // A polling loop refetches its query with the definition the query was
    // first fetched with while the loop existed. This is how a loop started
    // from a query key alone (see `acquirePollingLease`) learns what to fetch.
    if (loop && !loop.fetchFresh) {
      loop.fetchFresh = (): void => {
        // The outcome is recorded in the query cache either way, and the next
        // interval fetches again, so a failure needs no handling here.
        this.fetchQuery({
          ...options,
          queryFn,
          responseStruct,
          staleTime: 0,
        }).catch((error) =>
          log('Polling fetch failed', options.queryKey, error),
        );
      };
    }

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
   * (through this method or through `acquirePollingLease`) share one loop,
   * which uses the query definition of the first caller, runs at the smallest
   * interval currently requested and stops when the last handle is stopped and
   * the last lease has ended. `destroy` stops all polling.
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
    const { loop, handle } = this.#joinPollingLoop(
      this.#hashQueryKey(options.queryKey),
      interval,
    );

    if (!loop.fetchFresh) {
      // This is the first caller to define the query for this loop. Fetching
      // it records the definition on the loop (see `fetchQuery`). The outcome
      // is recorded in the query cache either way, and the next interval
      // fetches again, so a failure needs no handling here.
      this.fetchQuery(options).catch((error) =>
        log('Polling fetch failed', options.queryKey, error),
      );
    }

    return handle;
  }

  /**
   * Keep a query polled on behalf of a caller that cannot hold a
   * `PollingHandle`, such as a UI query client in another process, for a
   * limited time.
   *
   * The caller names the query by its key alone. The service polls it with the
   * definition (query function, response struct and other options) that the
   * query is fetched with through the service, so the method that the query
   * key names needs no extra code to be polled. Until the query has been
   * fetched that way the lease is held but nothing is fetched, and `polling`
   * is `false` in the result; the caller is expected to fetch the query
   * through the service as usual, which is what starts the polling.
   *
   * A lease shares the polling loop of its query with every other lease and
   * with every `startPolling` handle for the same query, and counts toward the
   * smallest-interval rule in the same way.
   *
   * A lease lasts for two intervals plus `POLLING_LEASE_GRACE_PERIOD`. Calling
   * this again with the same `holderId` and query key renews it (and changes
   * its interval, if a different one is given), so a holder that renews once
   * per interval keeps the query polled, and the lease of a holder that
   * disappears without calling `releasePollingLease` expires by itself.
   *
   * @param queryKey - The key of the query to poll. It must name an action of
   * this service.
   * @param options - The options for the lease.
   * @param options.holderId - Identifies the caller holding the lease.
   * @param options.interval - How often to refetch the query, in milliseconds.
   * @returns Whether the service is polling the query.
   * @throws If the query key does not belong to this service, if the holder ID
   * is not a non-empty string, or if the interval is not a positive, finite
   * number.
   */
  acquirePollingLease(
    queryKey: QueryKey,
    { holderId, interval }: PollingLeaseOptions,
  ): PollingLeaseStatus {
    if (
      !Array.isArray(queryKey) ||
      typeof queryKey[0] !== 'string' ||
      !queryKey[0].startsWith(`${this.name}:`)
    ) {
      throw new Error(
        `Polling leases must be for a query key that starts with an action of ${this.name}.`,
      );
    }

    if (typeof holderId !== 'string' || holderId.length === 0) {
      throw new Error('Polling lease holder ID must be a non-empty string.');
    }

    const queryHash = this.#hashQueryKey(queryKey);
    const leaseKey = this.#getPollingLeaseKey(holderId, queryHash);
    const existingLease = this.#pollingLeases.get(leaseKey);
    let lease = existingLease;

    if (lease?.interval !== interval) {
      // Join at the new interval before leaving at the old one, so that the
      // loop (and the query definition it holds) survives the change.
      lease = { ...this.#joinPollingLoop(queryHash, interval), interval };
      existingLease?.handle.stop();
      this.#pollingLeases.set(leaseKey, lease);
    }

    clearTimeout(existingLease?.expiryTimer);
    lease.expiryTimer = setTimeout(
      () => this.#releasePollingLease(leaseKey),
      Math.min(2 * interval + POLLING_LEASE_GRACE_PERIOD, MAX_TIMER_DELAY),
    );

    return { polling: lease.loop.fetchFresh !== undefined };
  }

  /**
   * Release a polling lease before it expires. Does nothing if the holder has
   * no lease for the query.
   *
   * @param queryKey - The key of the query the lease is for.
   * @param holderId - Identifies the caller holding the lease.
   */
  releasePollingLease(queryKey: QueryKey, holderId: string): void {
    this.#releasePollingLease(
      this.#getPollingLeaseKey(holderId, this.#hashQueryKey(queryKey)),
    );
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
    for (const lease of this.#pollingLeases.values()) {
      clearTimeout(lease.expiryTimer);
    }
    this.#pollingLeases.clear();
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
   * Hash a query key in the same way as the query cache.
   *
   * @param queryKey - The query key.
   * @returns The hash of the query key.
   */
  #hashQueryKey(queryKey: QueryKey): string {
    return this.#queryClient.defaultQueryOptions({ queryKey }).queryHash;
  }

  /**
   * Add a caller to the polling loop of a query, creating the loop if this is
   * the first caller.
   *
   * @param queryHash - The hash of the query to poll.
   * @param interval - How often the caller wants the query refetched, in
   * milliseconds.
   * @returns The loop, and a handle for removing the caller from it.
   * @throws If the interval is not a positive, finite number.
   */
  #joinPollingLoop(
    queryHash: string,
    interval: number,
  ): { loop: PollingLoop; handle: PollingHandle } {
    if (!Number.isFinite(interval) || interval <= 0) {
      throw new Error(
        `Polling interval must be a positive, finite number of milliseconds, but received: ${interval}.`,
      );
    }

    const loop: PollingLoop = this.#pollingLoops.get(queryHash) ?? {
      requestedIntervals: new Map(),
      refetch: () => loop.fetchFresh?.(),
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

    return { loop, handle };
  }

  /**
   * Get the key under which the polling lease of a holder for a query is
   * stored.
   *
   * @param holderId - Identifies the caller holding the lease.
   * @param queryHash - The hash of the query the lease is for.
   * @returns The key.
   */
  #getPollingLeaseKey(holderId: string, queryHash: string): string {
    return JSON.stringify([holderId, queryHash]);
  }

  /**
   * End a polling lease, if it still exists.
   *
   * @param leaseKey - The key the lease is stored under.
   */
  #releasePollingLease(leaseKey: string): void {
    const lease = this.#pollingLeases.get(leaseKey);

    if (!lease) {
      return;
    }

    clearTimeout(lease.expiryTimer);
    lease.handle.stop();
    this.#pollingLeases.delete(leaseKey);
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
