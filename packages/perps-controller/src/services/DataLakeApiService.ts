import { BaseDataService } from '@metamask/base-data-service';
import type {
  CreateServicePolicyOptions,
  DataServiceCacheUpdatedEvent,
  DataServiceGranularCacheUpdatedEvent,
  DataServiceInvalidateQueriesAction,
} from '@metamask/base-data-service';
import { HttpError } from '@metamask/controller-utils';
import type { Messenger } from '@metamask/messenger';

import { DATA_LAKE_API_CONFIG } from '../constants/perpsConfig.js';
import type { DataLakeApiServiceMethodActions } from './DataLakeApiService-method-action-types.js';

/**
 * An order event sent to the data lake. Prices that are not set are omitted
 * from the request body.
 */
export type DataLakeOrderReport = {
  user_id: string;
  symbol: string;
  sl_price?: number;
  tp_price?: number;
};

// === GENERAL ===

/**
 * The name of the {@link DataLakeApiService}, used to namespace the service's actions
 * and events.
 */
export const dataLakeApiServiceName = 'DataLakeApiService';

export type DataLakeApiServiceOptions = {
  messenger: DataLakeApiServiceMessenger;
  fetch: typeof fetch;
  policyOptions?: CreateServicePolicyOptions;
};

// === MESSENGER ===

const MESSENGER_EXPOSED_METHODS = ['reportOrder'] as const;

/**
 * Invalidates cached queries for {@link DataLakeApiService}.
 */
export type DataLakeApiServiceInvalidateQueriesAction =
  DataServiceInvalidateQueriesAction<typeof dataLakeApiServiceName>;

/**
 * Actions that {@link DataLakeApiService} exposes to other consumers.
 */
export type DataLakeApiServiceActions =
  | DataLakeApiServiceMethodActions
  | DataLakeApiServiceInvalidateQueriesAction;

/**
 * Actions from other messengers that {@link DataLakeApiService} calls.
 */
type AllowedActions = never;

/**
 * Published when {@link DataLakeApiService}'s cache is updated.
 */
export type DataLakeApiServiceCacheUpdatedEvent = DataServiceCacheUpdatedEvent<
  typeof dataLakeApiServiceName
>;

/**
 * Published when a key within {@link DataLakeApiService}'s cache is updated.
 */
export type DataLakeApiServiceGranularCacheUpdatedEvent =
  DataServiceGranularCacheUpdatedEvent<typeof dataLakeApiServiceName>;

/**
 * Events that {@link DataLakeApiService} exposes to other consumers.
 */
export type DataLakeApiServiceEvents =
  | DataLakeApiServiceCacheUpdatedEvent
  | DataLakeApiServiceGranularCacheUpdatedEvent;

/**
 * Events from other messengers that {@link DataLakeApiService} subscribes to.
 */
type AllowedEvents = never;

/**
 * The messenger restricted to actions and events accessed by
 * {@link DataLakeApiService}.
 */
export type DataLakeApiServiceMessenger = Messenger<
  typeof dataLakeApiServiceName,
  DataLakeApiServiceActions | AllowedActions,
  DataLakeApiServiceEvents | AllowedEvents
>;

// === SERVICE DEFINITION ===

/**
 * `DataLakeApiService` sends order events to the perps data lake API. It only
 * performs the request; `DataLakeService` decides when to report and retries.
 *
 * @example
 *
 * ``` ts
 * import { Messenger } from '@metamask/messenger';
 * import type {
 *   DataLakeApiServiceActions,
 *   DataLakeApiServiceEvents,
 * } from '@metamask/perps-controller';
 * import { DataLakeApiService } from '@metamask/perps-controller';
 *
 * const rootMessenger = new Messenger<
 *   'Root',
 *   DataLakeApiServiceActions,
 *   DataLakeApiServiceEvents
 * >({ namespace: 'Root' });
 * const serviceMessenger = new Messenger<
 *   'DataLakeApiService',
 *   DataLakeApiServiceActions,
 *   DataLakeApiServiceEvents,
 *   typeof rootMessenger
 * >({ namespace: 'DataLakeApiService', parent: rootMessenger });
 * new DataLakeApiService({ messenger: serviceMessenger, fetch });
 *
 * await rootMessenger.call('DataLakeApiService:reportOrder', bearerToken, {
 *   user_id: '0x111',
 *   symbol: 'BTC',
 * });
 * ```
 */
export class DataLakeApiService extends BaseDataService<
  typeof dataLakeApiServiceName,
  DataLakeApiServiceMessenger
> {
  /**
   * A function that can be used to make an HTTP request.
   */
  readonly #fetch: typeof fetch;

  /**
   * Constructs a new DataLakeApiService object.
   *
   * @param args - The constructor arguments.
   * @param args.messenger - The messenger suited for this service.
   * @param args.fetch - A function that can be used to make an HTTP request.
   * @param args.policyOptions - Options to pass to `createServicePolicy`, which
   * is used to wrap each request. See {@link CreateServicePolicyOptions}.
   */
  constructor({
    messenger,
    fetch: fetchFunction,
    policyOptions = {},
  }: DataLakeApiServiceOptions) {
    super({ name: dataLakeApiServiceName, messenger, policyOptions });
    this.#fetch = fetchFunction;

    this.messenger.registerMethodActionHandlers(
      this,
      MESSENGER_EXPOSED_METHODS,
    );
  }

  /**
   * Reports an order to the data lake API. The request is a write, so it is
   * not retried here.
   *
   * @param bearerToken - JWT for authentication.
   * @param order - The order event to report.
   * @returns The response status and body text.
   * @throws {HttpError} If the API responds with a non-2xx status.
   */
  async reportOrder(
    bearerToken: string,
    order: DataLakeOrderReport,
  ): Promise<{ status: number; body: string }> {
    return await this.executeMutation({
      mutationKey: [`${this.name}:reportOrder`],
      mutationFn: async () => {
        const response = await this.#fetch(
          DATA_LAKE_API_CONFIG.OrdersEndpoint,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${bearerToken}`,
            },
            body: JSON.stringify(order),
          },
        );
        if (!response.ok) {
          throw new HttpError(
            response.status,
            `DataLake API error: ${response.status}`,
          );
        }
        // The body can be empty (for example on a 201).
        const body = await response.text();
        return { status: response.status, body };
      },
    });
  }
}
