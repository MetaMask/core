import { BaseDataService } from '@metamask/base-data-service';
import type {
  CreateServicePolicyOptions,
  DataServiceCacheUpdatedEvent,
  DataServiceGranularCacheUpdatedEvent,
  DataServiceInvalidateQueriesAction,
} from '@metamask/base-data-service';
import { HttpError } from '@metamask/controller-utils';
import type { Messenger } from '@metamask/messenger';

import type { OrderInput } from '../types/perps/index.js';
import type { PerpNotificationsServiceMethodActions } from './perp-notifications-method-action-types.js';

export const PERPS_API = 'https://perps.api.cx.metamask.io';
export const PERPS_API_CREATE_ORDERS = `${PERPS_API}/api/v1/orders`;

// === GENERAL ===

/**
 * The name of the {@link PerpNotificationsService}, used to namespace the
 * service's actions and events.
 */
export const perpNotificationsServiceName = 'PerpNotificationsService';

export type PerpNotificationsServiceOptions = {
  messenger: PerpNotificationsServiceMessenger;
  fetch: typeof fetch;
  policyOptions?: CreateServicePolicyOptions;
};

// === MESSENGER ===

const MESSENGER_EXPOSED_METHODS = ['createPerpOrderNotification'] as const;

/**
 * Invalidates cached queries for {@link PerpNotificationsService}.
 */
export type PerpNotificationsServiceInvalidateQueriesAction =
  DataServiceInvalidateQueriesAction<typeof perpNotificationsServiceName>;

/**
 * Actions that {@link PerpNotificationsService} exposes to other consumers.
 */
export type PerpNotificationsServiceActions =
  | PerpNotificationsServiceMethodActions
  | PerpNotificationsServiceInvalidateQueriesAction;

/**
 * Actions from other messengers that {@link PerpNotificationsService} calls.
 */
type AllowedActions = never;

/**
 * Published when {@link PerpNotificationsService}'s cache is updated.
 */
export type PerpNotificationsServiceCacheUpdatedEvent =
  DataServiceCacheUpdatedEvent<typeof perpNotificationsServiceName>;

/**
 * Published when a key within {@link PerpNotificationsService}'s cache is
 * updated.
 */
export type PerpNotificationsServiceGranularCacheUpdatedEvent =
  DataServiceGranularCacheUpdatedEvent<typeof perpNotificationsServiceName>;

/**
 * Events that {@link PerpNotificationsService} exposes to other consumers.
 */
export type PerpNotificationsServiceEvents =
  | PerpNotificationsServiceCacheUpdatedEvent
  | PerpNotificationsServiceGranularCacheUpdatedEvent;

/**
 * Events from other messengers that {@link PerpNotificationsService}
 * subscribes to.
 */
type AllowedEvents = never;

/**
 * The messenger restricted to actions and events accessed by
 * {@link PerpNotificationsService}.
 */
export type PerpNotificationsServiceMessenger = Messenger<
  typeof perpNotificationsServiceName,
  PerpNotificationsServiceActions | AllowedActions,
  PerpNotificationsServiceEvents | AllowedEvents
>;

// === SERVICE DEFINITION ===

/**
 * `PerpNotificationsService` communicates with the Perps API to create
 * notification subscriptions for perp orders.
 *
 * @example
 *
 * ``` ts
 * import { Messenger } from '@metamask/messenger';
 * import type {
 *   PerpNotificationsServiceActions,
 *   PerpNotificationsServiceEvents,
 * } from '@metamask/notification-services-controller';
 * import { PerpNotificationsService } from '@metamask/notification-services-controller';
 *
 * const rootMessenger = new Messenger<
 *   'Root',
 *   PerpNotificationsServiceActions,
 *   PerpNotificationsServiceEvents,
 * >({ namespace: 'Root' });
 * const serviceMessenger = new Messenger<
 *   'PerpNotificationsService',
 *   PerpNotificationsServiceActions,
 *   PerpNotificationsServiceEvents,
 *   typeof rootMessenger,
 * >({
 *   namespace: 'PerpNotificationsService',
 *   parent: rootMessenger,
 * });
 * new PerpNotificationsService({ messenger: serviceMessenger, fetch });
 *
 * await rootMessenger.call(
 *   'PerpNotificationsService:createPerpOrderNotification',
 *   bearerToken,
 *   { user_id: '0x111', coin: '0x222' },
 * );
 * ```
 */
export class PerpNotificationsService extends BaseDataService<
  typeof perpNotificationsServiceName,
  PerpNotificationsServiceMessenger
> {
  /**
   * A function that can be used to make an HTTP request.
   */
  readonly #fetch: typeof fetch;

  /**
   * Constructs a new PerpNotificationsService object.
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
  }: PerpNotificationsServiceOptions) {
    super({ name: perpNotificationsServiceName, messenger, policyOptions });
    this.#fetch = fetchFunction;

    this.messenger.registerMethodActionHandlers(
      this,
      MESSENGER_EXPOSED_METHODS,
    );
  }

  /**
   * Sends a perp order to the Perps API to create a perp order notification
   * subscription. The request is a write, so it is not retried.
   *
   * @param bearerToken - JWT for authentication.
   * @param orderInput - The order input.
   * @throws {HttpError} If the API responds with a non-2xx status.
   */
  async createPerpOrderNotification(
    bearerToken: string,
    orderInput: OrderInput,
  ): Promise<void> {
    await this.executeMutation({
      mutationKey: [`${this.name}:createPerpOrderNotification`],
      mutationFn: async () => {
        const response = await this.#fetch(PERPS_API_CREATE_ORDERS, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${bearerToken}`,
          },
          body: JSON.stringify(orderInput),
        });
        if (!response.ok) {
          throw new HttpError(
            response.status,
            `Fetching '${PERPS_API_CREATE_ORDERS}' failed with status '${response.status}'`,
          );
        }
        // The response body is not used, and `executeMutation` needs JSON.
        return null;
      },
    });
  }
}
