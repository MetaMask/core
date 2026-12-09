import { BaseDataService } from '@metamask/base-data-service';
import type {
  CreateServicePolicyOptions,
  DataServiceCacheUpdatedEvent,
  DataServiceGranularCacheUpdatedEvent,
  DataServiceInvalidateQueriesAction,
} from '@metamask/base-data-service';
import { HttpError } from '@metamask/controller-utils';
import type { Messenger } from '@metamask/messenger';

import type { LighterNotificationApiServiceMethodActions } from './LighterNotificationApiService-method-action-types.js';

// === GENERAL ===

/**
 * The name of the {@link LighterNotificationApiService}, used to namespace the service's actions
 * and events.
 */
export const lighterNotificationApiServiceName =
  'LighterNotificationApiService';

export type LighterNotificationApiServiceOptions = {
  messenger: LighterNotificationApiServiceMessenger;
  fetch: typeof fetch;
  policyOptions?: CreateServicePolicyOptions;
};

// === MESSENGER ===

const MESSENGER_EXPOSED_METHODS = ['enrollAccount'] as const;

/**
 * Invalidates cached queries for {@link LighterNotificationApiService}.
 */
export type LighterNotificationApiServiceInvalidateQueriesAction =
  DataServiceInvalidateQueriesAction<typeof lighterNotificationApiServiceName>;

/**
 * Actions that {@link LighterNotificationApiService} exposes to other consumers.
 */
export type LighterNotificationApiServiceActions =
  | LighterNotificationApiServiceMethodActions
  | LighterNotificationApiServiceInvalidateQueriesAction;

/**
 * Actions from other messengers that {@link LighterNotificationApiService} calls.
 */
type AllowedActions = never;

/**
 * Published when {@link LighterNotificationApiService}'s cache is updated.
 */
export type LighterNotificationApiServiceCacheUpdatedEvent =
  DataServiceCacheUpdatedEvent<typeof lighterNotificationApiServiceName>;

/**
 * Published when a key within {@link LighterNotificationApiService}'s cache is updated.
 */
export type LighterNotificationApiServiceGranularCacheUpdatedEvent =
  DataServiceGranularCacheUpdatedEvent<
    typeof lighterNotificationApiServiceName
  >;

/**
 * Events that {@link LighterNotificationApiService} exposes to other consumers.
 */
export type LighterNotificationApiServiceEvents =
  | LighterNotificationApiServiceCacheUpdatedEvent
  | LighterNotificationApiServiceGranularCacheUpdatedEvent;

/**
 * Events from other messengers that {@link LighterNotificationApiService} subscribes to.
 */
type AllowedEvents = never;

/**
 * The messenger restricted to actions and events accessed by
 * {@link LighterNotificationApiService}.
 */
export type LighterNotificationApiServiceMessenger = Messenger<
  typeof lighterNotificationApiServiceName,
  LighterNotificationApiServiceActions | AllowedActions,
  LighterNotificationApiServiceEvents | AllowedEvents
>;

// === SERVICE DEFINITION ===

/**
 * `LighterNotificationApiService` tells notify-perps which Lighter account to
 * watch for the signed-in profile. It only performs the request;
 * `LighterNotificationEnrollmentService` decides when to enroll and retries.
 *
 * @example
 *
 * ``` ts
 * import { Messenger } from '@metamask/messenger';
 * import type {
 *   LighterNotificationApiServiceActions,
 *   LighterNotificationApiServiceEvents,
 * } from '@metamask/perps-controller';
 * import { LighterNotificationApiService } from '@metamask/perps-controller';
 *
 * const rootMessenger = new Messenger<
 *   'Root',
 *   LighterNotificationApiServiceActions,
 *   LighterNotificationApiServiceEvents
 * >({ namespace: 'Root' });
 * const serviceMessenger = new Messenger<
 *   'LighterNotificationApiService',
 *   LighterNotificationApiServiceActions,
 *   LighterNotificationApiServiceEvents,
 *   typeof rootMessenger
 * >({ namespace: 'LighterNotificationApiService', parent: rootMessenger });
 * new LighterNotificationApiService({ messenger: serviceMessenger, fetch });
 *
 * await rootMessenger.call(
 *   'LighterNotificationApiService:enrollAccount',
 *   'https://notify-perps.example/api/v1/lighter/accounts',
 *   bearerToken,
 *   9828,
 * );
 * ```
 */
export class LighterNotificationApiService extends BaseDataService<
  typeof lighterNotificationApiServiceName,
  LighterNotificationApiServiceMessenger
> {
  /**
   * A function that can be used to make an HTTP request.
   */
  readonly #fetch: typeof fetch;

  /**
   * Constructs a new LighterNotificationApiService object.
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
  }: LighterNotificationApiServiceOptions) {
    super({
      name: lighterNotificationApiServiceName,
      messenger,
      policyOptions,
    });
    this.#fetch = fetchFunction;

    this.messenger.registerMethodActionHandlers(
      this,
      MESSENGER_EXPOSED_METHODS,
    );
  }

  /**
   * Enrolls a Lighter account with notify-perps. The profile comes from the
   * bearer token, so the body is only the account index. The server treats the
   * call as idempotent, but it is a write, so it is not retried here.
   *
   * @param url - The full enrollment endpoint URL.
   * @param bearerToken - JWT for authentication.
   * @param accountIndex - The Lighter account index.
   * @returns The response status.
   * @throws {HttpError} If the API responds with a non-2xx status.
   */
  async enrollAccount(
    url: string,
    bearerToken: string,
    accountIndex: number,
  ): Promise<{ status: number }> {
    return await this.executeMutation({
      mutationKey: [`${this.name}:enrollAccount`],
      mutationFn: async () => {
        const response = await this.#fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${bearerToken}`,
          },
          body: JSON.stringify({ account_index: accountIndex }),
        });
        if (!response.ok) {
          throw new HttpError(
            response.status,
            `Lighter notification enrollment API error: ${response.status}`,
          );
        }
        return { status: response.status };
      },
    });
  }
}
