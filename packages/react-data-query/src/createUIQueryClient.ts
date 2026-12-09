import type {
  DataServiceGranularCacheUpdatedEvent,
  DataServiceGranularCacheUpdatedPayload,
  PollingLeaseOptions,
} from '@metamask/base-data-service';
import { Json, assert, isObject } from '@metamask/utils';
import {
  focusManager,
  hashKey,
  hydrate,
  QueryCacheNotifyEvent,
  QueryClient,
  InvalidateQueryFilters,
  InvalidateOptions,
  QueryKey,
  QueryClientConfig,
  Mutation,
  MutationOptions,
  MutationState,
  MutationFunction,
} from '@tanstack/query-core';
import { v4 as uuidV4 } from 'uuid';

import { hydrateMutations, readGlobalId } from './hydrateMutations.js';
import { createModuleLogger, projectLogger } from './loggers.js';

const log = createModuleLogger(projectLogger, 'createUIQueryClient');

/**
 * Handles granular cache update events emitted by data services.
 */
type DataServiceGranularCacheUpdatedHandler = (
  payload: DataServiceGranularCacheUpdatedPayload,
) => void;

/**
 * The key in the `meta` of a query observer's options that holds the interval,
 * in milliseconds, at which the observer wants the data service to poll the
 * query. The `useQuery` hook in this package sets it from `refetchInterval`.
 */
export const POLLING_INTERVAL_META_KEY = 'dataServicePollingInterval';

/**
 * A query as the query cache reports it in its events.
 */
type ObservedQuery = QueryCacheNotifyEvent['query'];

/**
 * The polling that the observers of a query in the UI are asking a data service
 * for.
 */
type PollingDemand = {
  readonly service: string;
  readonly queryKey: QueryKey;
  /**
   * The smallest interval requested by an observer, in milliseconds.
   */
  readonly interval: number;
  /**
   * Whether any observer wants polling to continue while the UI is not focused.
   */
  continuesInBackground: boolean;
  /**
   * The timer that renews the polling lease once per interval.
   */
  timer?: ReturnType<typeof setInterval>;
};

/**
 * A narrower subset of the `Messenger` type, tailored to the messenger
 * that `createUIQueryClient` interacts with.
 */
type MessengerAdapter<DataServiceName extends string> = {
  /**
   * Call an action on one of the configured data services.
   *
   * Note: The parameters are typed as `unknown[]` rather than `Json[]`. For
   * concrete messengers, each action's parameters exist as fixed-length tuple,
   * and a variadic `Json[]` is not assignable to a fixed-length tuple, so using
   * `Json[]` here would reject otherwise valid messengers.
   */
  call(
    actionType: `${DataServiceName}:${string}`,
    ...params: unknown[]
  ): unknown;

  /**
   * Subscribe to a granular cache update event on one of the configured data
   * services.
   */
  subscribe(
    eventType: DataServiceGranularCacheUpdatedEvent<DataServiceName>['type'],
    handler: DataServiceGranularCacheUpdatedHandler,
  ): void;

  /**
   * Unsubscribe from a granular cache update event on one of the configured
   * data services.
   */
  unsubscribe(
    eventType: DataServiceGranularCacheUpdatedEvent<DataServiceName>['type'],
    handler: DataServiceGranularCacheUpdatedHandler,
  ): void;
};

/**
 * Create a QueryClient that enables data services to power queries and mutations via a messenger adapter.
 *
 * This returns a wrapped version of TanStack Query's QueryClient interface. Note that while some methods such as `invalidateQueries` have support for data services, some such as `setQueryData` do not.
 *
 * While a data service query is observed through this package's `useQuery` with a numeric `refetchInterval`, the client asks the data service to poll the query in the background by holding a polling lease (see `BaseDataService.acquirePollingLease`), which it renews once per interval and releases when the last such observer is removed. Polled data arrives through the `:cacheUpdated:${hash}` event. On any renewal where the data service reports that it is not polling the query (or does not support polling leases), the client refetches the query through the data service itself.
 *
 * @param dataServices - A list of data services.
 * @param messenger - A messenger-like object with the following constraints: 1) the messenger must support the `call`, `subscribe` and `unsubscribe` methods; 2) all action handler arguments and event payloads must be JSON-compatible; 3) the messenger must minimally support actions that are scoped to the designated data services and must minimally support the `:cacheUpdated:${hash}` event scoped to the designated data services.
 * @param config - Optional query client configuration options.
 * @returns The created QueryClient.
 */
export function createUIQueryClient<DataServiceNames extends readonly string[]>(
  dataServices: DataServiceNames,
  messenger: MessengerAdapter<DataServiceNames[number]>,
  config: QueryClientConfig = {},
): QueryClient {
  const subscriptions = new Map<
    string,
    DataServiceGranularCacheUpdatedHandler
  >();

  // Tracks how many mutation observers are currently relying on each mutation
  // key's cache subscription. Unlike queries, a `Mutation` does not expose its
  // observer count publicly, so we count observers ourselves and only tear down
  // the messenger subscription once the last observer for a key is removed.
  const mutationObserverCounts = new Map<string, number>();

  // Identifies this client to data services as the holder of its polling
  // leases, so that two UI clients polling the same query hold separate leases.
  const pollingLeaseHolderId = uuidV4();

  // The polling this client is currently asking data services for, keyed by
  // query hash.
  const pollingDemands = new Map<string, PollingDemand>();

  /**
   * Check whether a name is one of the provided data service names.
   *
   * @param service - The service name to check.
   * @returns Whether the service name is configured.
   */
  function isRecognizedDataService(
    service: string,
  ): service is DataServiceNames[number] {
    return dataServices.some((dataService) => dataService === service);
  }

  /**
   * Check whether an action belongs to one of the provided data services.
   *
   * @param action - The action name to check.
   * @returns Whether the action belongs to a configured data service.
   */
  function isRecognizedDataServiceAction(
    action: string,
  ): action is `${DataServiceNames[number]}:${string}` {
    return isRecognizedDataService(action.split(':')[0]);
  }

  /**
   * Parse a query key to detect a service name.
   *
   * @param queryKey - The query key.
   * @returns The service name if it parsing succeeded, otherwise null.
   */
  function parseQueryKey(queryKey: QueryKey): DataServiceNames[number] | null {
    const action = queryKey[0];

    if (typeof action !== 'string') {
      return null;
    }

    const service = action.split(':')[0];

    if (!isRecognizedDataService(service)) {
      return null;
    }

    return service;
  }

  /**
   * The default `mutationFn` for data-service mutations. It uses the
   * `mutationKey` to call an action on a data service through the messenger.
   *
   * This is a separate function so that we can use it to determine whether a
   * custom `mutationFn` was used when the mutation was executed.
   *
   * @param _variables - The variables with which the mutation is being
   * executed. Unused.
   * @param context - The context associated with the mutation. Holds the
   * `mutationKey`.
   * @returns The result of the data service action.
   */
  const defaultDataServiceMutationFn: MutationFunction = async (
    _variables,
    context,
  ): Promise<unknown> => {
    const { mutationKey } = context;

    assert(
      mutationKey !== undefined,
      "You must pass a `mutationKey` that calls an action on the messenger provided to `createUIQueryClient`, e.g. `mutationKey: ['ExampleDataService:createOrder', ...]`.",
    );

    const [action, ...params] = mutationKey;

    assert(
      typeof action === 'string' && isRecognizedDataServiceAction(action),
      "You must pass a `mutationKey` that calls an action on the messenger provided to `createUIQueryClient`, e.g. `mutationKey: ['ExampleDataService:createOrder', ...]`.",
    );

    log(`Detected mutation request, calling action: "${action}"`);

    // We assume that this mutation already has a global ID. (It was
    // added by our `MutationCache.build` override below.)
    const globalId = readGlobalId(context.meta);
    // We can't realistically test that it doesn't have a global ID, however,
    // since `MutationCache.build` always runs first.
    // istanbul ignore next
    assert(
      globalId !== undefined,
      'Expected mutation to have a `globalId` in its `meta` by the time its `mutationFn` runs, but none was found. This is a bug in `createUIQueryClient`.',
    );

    return await messenger.call(action, ...(params as Json[]), globalId);
  };

  const client: QueryClient = new QueryClient({
    ...config,
    defaultOptions: {
      queries: {
        ...config.defaultOptions?.queries,
        queryFn: async (options): Promise<unknown> => {
          const { queryKey } = options;

          const action = queryKey[0];

          assert(
            typeof action === 'string' && isRecognizedDataServiceAction(action),
            "You must pass a `queryKey` that calls an action on the messenger provided to `createUIQueryClient`, e.g. `queryKey: ['ExampleDataService:getAssets', ...]`.",
          );

          const params = options.queryKey.slice(1);
          if (options.pageParam !== undefined) {
            params.push(options.pageParam);
          }

          return await messenger.call(action, ...params);
        },
      },
      mutations: {
        ...config.defaultOptions?.mutations,
        mutationFn: defaultDataServiceMutationFn,
      },
    },
  });

  /**
   * Work out what polling the observers of a query are asking for.
   *
   * @param query - The query.
   * @returns The smallest interval requested by an enabled observer and whether
   * any of those observers wants polling to continue while the UI is not
   * focused, or null if no enabled observer is asking for polling.
   */
  function getRequestedPolling(
    query: ObservedQuery,
  ): Pick<PollingDemand, 'interval' | 'continuesInBackground'> | null {
    let interval = Number.POSITIVE_INFINITY;
    let continuesInBackground = false;

    for (const observer of query.observers) {
      const { enabled, meta, refetchIntervalInBackground } = observer.options;
      const requestedInterval = meta?.[POLLING_INTERVAL_META_KEY];
      const isEnabled =
        (typeof enabled === 'function' ? enabled(query) : enabled) !== false;

      if (
        isEnabled &&
        typeof requestedInterval === 'number' &&
        Number.isFinite(requestedInterval) &&
        requestedInterval > 0
      ) {
        interval = Math.min(interval, requestedInterval);
        continuesInBackground ||= refetchIntervalInBackground === true;
      }
    }

    return interval === Number.POSITIVE_INFINITY
      ? null
      : { interval, continuesInBackground };
  }

  /**
   * Acquire or renew the polling lease for a query, so that the data service
   * keeps polling it. If the data service is not polling the query, refetch the
   * query through the data service instead, as an observer with a
   * `refetchInterval` would. (That fetch is also what lets the data service
   * learn the definition of the query and start polling it.)
   *
   * Does nothing while the UI is not focused, unless an observer has set
   * `refetchIntervalInBackground`; the lease is then left to expire.
   *
   * @param hash - The hash of the query.
   * @param demand - The polling to ask for.
   */
  async function renewPollingLease(
    hash: string,
    demand: PollingDemand,
  ): Promise<void> {
    if (!demand.continuesInBackground && !focusManager.isFocused()) {
      return;
    }

    const { service, queryKey, interval } = demand;
    const options: PollingLeaseOptions = {
      holderId: pollingLeaseHolderId,
      interval,
    };
    let isPolledByService = false;

    try {
      // The data service is called before anything is awaited, so that a lease
      // acquired because an observer was added reaches the data service ahead
      // of that observer's first fetch, which the data service learns the
      // definition of the query from. Calling it inside an async function
      // means that this function still yields before going on, even if the
      // messenger throws.
      const status = await (async (): Promise<unknown> =>
        messenger.call(`${service}:acquirePollingLease`, queryKey, options))();
      isPolledByService = isObject(status) && status.polling === true;
    } catch (error) {
      log(`Could not acquire polling lease from ${service}`, queryKey, error);
    }

    if (!isPolledByService && pollingDemands.get(hash) === demand) {
      await client.refetchQueries(
        { queryKey, exact: true, type: 'active' },
        { cancelRefetch: false },
      );
    }
  }

  /**
   * Bring the polling this client asks a data service for in line with what the
   * observers of a query currently request: acquire a lease if polling is
   * newly requested or the smallest requested interval changed, and release it
   * if polling is no longer requested.
   *
   * @param service - The data service the query belongs to.
   * @param query - The query.
   * @param requestedPolling - The polling requested for the query, or null if
   * there is none.
   */
  function syncPollingDemand(
    service: string,
    query: ObservedQuery,
    requestedPolling: ReturnType<typeof getRequestedPolling>,
  ): void {
    const hash = query.queryHash;
    const currentDemand = pollingDemands.get(hash);

    if (requestedPolling?.interval === currentDemand?.interval) {
      if (currentDemand && requestedPolling) {
        currentDemand.continuesInBackground =
          requestedPolling.continuesInBackground;
      }
      return;
    }

    clearInterval(currentDemand?.timer);

    if (!requestedPolling) {
      pollingDemands.delete(hash);
      // The lease expires by itself if this does not get through.
      Promise.resolve()
        .then(() =>
          messenger.call(
            `${service}:releasePollingLease`,
            query.queryKey,
            pollingLeaseHolderId,
          ),
        )
        .catch((error) =>
          log(
            `Could not release polling lease from ${service}`,
            query.queryKey,
            error,
          ),
        );
      return;
    }

    const demand: PollingDemand = {
      service,
      // The query cache reports queries with their type parameters erased.
      queryKey: query.queryKey as QueryKey,
      ...requestedPolling,
    };
    const renew = (): void => {
      renewPollingLease(hash, demand).catch(
        // `renewPollingLease` handles the failures it can have.
        // istanbul ignore next
        (error) => log('Could not renew polling lease', query.queryKey, error),
      );
    };
    demand.timer = setInterval(renew, demand.interval);
    pollingDemands.set(hash, demand);
    renew();
  }

  const queryCache = client.getQueryCache();
  queryCache.subscribe((event) => {
    const { query } = event;

    const hash = query.queryHash;
    const hasSubscription = subscriptions.has(hash);
    const observerCount = query.getObserversCount();

    const service = parseQueryKey(query.queryKey);

    if (!service) {
      return;
    }

    if (
      event.type === 'observerAdded' ||
      event.type === 'observerRemoved' ||
      event.type === 'observerOptionsUpdated'
    ) {
      syncPollingDemand(service, query, getRequestedPolling(query));
    } else if (event.type === 'removed') {
      // A query can be removed while it is still observed, for example by
      // `QueryClient.clear`, in which case no observer is reported as removed.
      syncPollingDemand(service, query, null);
    }

    if (
      !hasSubscription &&
      event.type === 'observerAdded' &&
      observerCount === 1
    ) {
      const cacheListener: DataServiceGranularCacheUpdatedHandler = (
        payload,
      ) => {
        if (payload.type === 'removed') {
          return;
        }

        log('Hydrating with', payload.state);
        hydrate(client, payload.state);
      };

      subscriptions.set(hash, cacheListener);
      messenger.subscribe(`${service}:cacheUpdated:${hash}`, cacheListener);
    } else if (
      event.type === 'observerRemoved' &&
      observerCount === 0 &&
      hasSubscription
    ) {
      const subscriptionListener = subscriptions.get(hash);

      // We can't write a test for this, as it's unrealistic
      // (we just need a check to appease TypeScript).
      // istanbul ignore next
      if (subscriptionListener) {
        messenger.unsubscribe(
          `${service}:cacheUpdated:${hash}`,
          subscriptionListener,
        );
      }
      subscriptions.delete(hash);
    }
  });

  const mutationCache = client.getMutationCache();
  mutationCache.subscribe((event) => {
    const { mutation } = event;

    if (!mutation?.options.mutationKey) {
      return;
    }

    const service = parseQueryKey(mutation.options.mutationKey);

    if (!service) {
      return;
    }

    const hash = hashKey(mutation.options.mutationKey);
    const hasSubscription = subscriptions.has(hash);

    log(
      `[mutationCache subscription] Received event "${event.type}". Details:`,
      event.mutation,
    );

    if (event.type === 'observerAdded') {
      mutationObserverCounts.set(
        hash,
        (mutationObserverCounts.get(hash) ?? 0) + 1,
      );

      log('[mutationCache subscription] hasSubscription =', hasSubscription);

      if (!hasSubscription) {
        const cacheListener = (
          payload: DataServiceGranularCacheUpdatedPayload,
        ): void => {
          log(
            `[mutationCache subscription] cacheUpdated:${hash} emitted`,
            payload,
          );

          // Only `updated` events have meaningful mutation state to sync.
          // When a mutation is first created, an `added` event is fired and the
          // state is `idle` with no result; hydrating that would clobber a UI
          // mutation that has already moved to `pending`, `success`, or
          // `error`. (And a `removed` event has no state at all.)
          if (payload.type !== 'updated') {
            return;
          }

          hydrateMutations(client, payload.state);
        };

        subscriptions.set(hash, cacheListener);
        messenger.subscribe(`${service}:cacheUpdated:${hash}`, cacheListener);
      }
    } else if (event.type === 'observerRemoved' && hasSubscription) {
      // We can assume that if an observed mutation is removed, it must have
      // first been added; and that when it was added, the observer count was
      // initialized. (There's no real way to test the alternative, anyway.)
      // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
      const remainingObservers = mutationObserverCounts.get(hash)! - 1;

      if (remainingObservers > 0) {
        mutationObserverCounts.set(hash, remainingObservers);
        return;
      }

      mutationObserverCounts.delete(hash);

      const subscriptionListener = subscriptions.get(hash);

      // A subscription always has a listener, since both are set together when
      // the first observer is added.
      // istanbul ignore next
      if (subscriptionListener) {
        messenger.unsubscribe(
          `${service}:cacheUpdated:${hash}`,
          subscriptionListener,
        );
      }
      subscriptions.delete(hash);
    }
  });

  // Override invalidateQueries to ensure the data service is invalidated as well.

  const originalInvalidate = client.invalidateQueries.bind(client);

  client.invalidateQueries = async (
    filters?: InvalidateQueryFilters,
    options?: InvalidateOptions,
  ): Promise<void> => {
    const queries = client.getQueryCache().findAll(filters);

    const services = [
      ...new Set(queries.map((query) => parseQueryKey(query.queryKey))),
    ];

    await Promise.all(
      services.map(async (service) => {
        if (!service) {
          return null;
        }

        return messenger.call(`${service}:invalidateQueries`, filters, options);
      }),
    );

    return originalInvalidate(filters, options);
  };

  // Override `build` to ensure that any data-service mutation created via
  // `executeMutation` or manually has a `globalId`.

  const originalBuildMutation = mutationCache.build.bind(mutationCache);

  mutationCache.build = function <TData, TError, TVariables, TOnMutateResult>(
    buildClient: QueryClient,
    options: MutationOptions<TData, TError, TVariables, TOnMutateResult>,
    state?: MutationState<TData, TError, TVariables, TOnMutateResult>,
  ): Mutation<TData, TError, TVariables, TOnMutateResult> {
    const mutation = originalBuildMutation(buildClient, options, state);
    const { mutationFn } = mutation.options;

    if (
      // We know that a custom `mutationFn` was provided because it
      // is not the default (which is defined above).
      mutationFn !== defaultDataServiceMutationFn ||
      // No need to add a global ID if there's already one.
      readGlobalId(mutation.options.meta) !== undefined
    ) {
      return mutation;
    }

    const globalId = uuidV4();

    // Give the mutation its own `options`/`meta` objects rather than mutating
    // in place. When options are already defaulted, TanStack returns the shared
    // observer options as-is, so mutating them would leak this mutation's
    // `globalId` back onto the observer and cause the next mutation built from
    // that observer to reuse the same id.
    const originalSetMutationOptions = mutation.setOptions.bind(mutation);
    originalSetMutationOptions({
      ...mutation.options,
      meta: { ...mutation.options.meta, globalId },
    });

    // `MutationObserver.setOptions` (triggered on every re-render) replaces a
    // pending mutation's options wholesale, which would otherwise strip the
    // `globalId` and stop the mutation from matching its service-side cache
    // updates. Preserve the established `globalId` across such updates.
    mutation.setOptions = (nextOptions): void => {
      originalSetMutationOptions({
        ...nextOptions,
        meta: { ...nextOptions.meta, globalId },
      });
    };

    return mutation;
  };

  return client;
}
