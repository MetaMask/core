import { BaseDataService } from '@metamask/base-data-service';
import type {
  CreateServicePolicyOptions,
  DataServiceCacheUpdatedEvent,
  DataServiceGranularCacheUpdatedEvent,
  DataServiceInvalidateQueriesAction,
} from '@metamask/base-data-service';
import { HttpError } from '@metamask/controller-utils';
import type { Messenger } from '@metamask/messenger';
import type { Json } from '@metamask/utils';
import { stringToBytes } from '@metamask/utils';

import { TERMINAL_API_CONFIG } from '../constants/perpsConfig.js';
import type { TerminalApiServiceMethodActions } from './TerminalApiService-method-action-types.js';

/**
 * The largest global snapshot body that is accepted.
 */
export const TERMINAL_GLOBAL_SNAPSHOT_MAX_PAYLOAD_BYTES = 1_048_576;

// === GENERAL ===

/**
 * The name of the {@link TerminalApiService}, used to namespace the service's
 * actions and events.
 */
export const terminalApiServiceName = 'TerminalApiService';

export type TerminalApiServiceOptions = {
  messenger: TerminalApiServiceMessenger;
  fetch: typeof fetch;
  policyOptions?: CreateServicePolicyOptions;
};

// === MESSENGER ===

const MESSENGER_EXPOSED_METHODS = [
  'fetchMarkets',
  'fetchGlobalSnapshot',
] as const;

/**
 * Invalidates cached queries for {@link TerminalApiService}.
 */
export type TerminalApiServiceInvalidateQueriesAction =
  DataServiceInvalidateQueriesAction<typeof terminalApiServiceName>;

/**
 * Actions that {@link TerminalApiService} exposes to other consumers.
 */
export type TerminalApiServiceActions =
  | TerminalApiServiceMethodActions
  | TerminalApiServiceInvalidateQueriesAction;

/**
 * Actions from other messengers that {@link TerminalApiService} calls.
 */
type AllowedActions = never;

/**
 * Published when {@link TerminalApiService}'s cache is updated.
 */
export type TerminalApiServiceCacheUpdatedEvent = DataServiceCacheUpdatedEvent<
  typeof terminalApiServiceName
>;

/**
 * Published when a key within {@link TerminalApiService}'s cache is updated.
 */
export type TerminalApiServiceGranularCacheUpdatedEvent =
  DataServiceGranularCacheUpdatedEvent<typeof terminalApiServiceName>;

/**
 * Events that {@link TerminalApiService} exposes to other consumers.
 */
export type TerminalApiServiceEvents =
  | TerminalApiServiceCacheUpdatedEvent
  | TerminalApiServiceGranularCacheUpdatedEvent;

/**
 * Events from other messengers that {@link TerminalApiService} subscribes to.
 */
type AllowedEvents = never;

/**
 * The messenger restricted to actions and events accessed by
 * {@link TerminalApiService}.
 */
export type TerminalApiServiceMessenger = Messenger<
  typeof terminalApiServiceName,
  TerminalApiServiceActions | AllowedActions,
  TerminalApiServiceEvents | AllowedEvents
>;

// === SERVICE DEFINITION ===

/**
 * `TerminalApiService` fetches raw market data from the MetaMask Terminal API.
 * It only performs and caches the requests; `TerminalMarketService` validates
 * the responses and maps them to market data.
 *
 * Requests are not retried unless `policyOptions.maxRetries` is set, so a slow
 * Terminal API lets the caller fall back to the provider within one timeout.
 *
 * @example
 *
 * ``` ts
 * import { Messenger } from '@metamask/messenger';
 * import type {
 *   TerminalApiServiceActions,
 *   TerminalApiServiceEvents,
 * } from '@metamask/perps-controller';
 * import { TerminalApiService } from '@metamask/perps-controller';
 *
 * const rootMessenger = new Messenger<
 *   'Root',
 *   TerminalApiServiceActions,
 *   TerminalApiServiceEvents
 * >({ namespace: 'Root' });
 * const serviceMessenger = new Messenger<
 *   'TerminalApiService',
 *   TerminalApiServiceActions,
 *   TerminalApiServiceEvents,
 *   typeof rootMessenger
 * >({ namespace: 'TerminalApiService', parent: rootMessenger });
 * new TerminalApiService({ messenger: serviceMessenger, fetch });
 *
 * const items = await rootMessenger.call(
 *   'TerminalApiService:fetchMarkets',
 *   'https://terminal.example.com/markets',
 * );
 * ```
 */
export class TerminalApiService extends BaseDataService<
  typeof terminalApiServiceName,
  TerminalApiServiceMessenger
> {
  /**
   * A function that can be used to make an HTTP request.
   */
  readonly #fetch: typeof fetch;

  /**
   * Constructs a new TerminalApiService object.
   *
   * @param args - The constructor arguments.
   * @param args.messenger - The messenger suited for this service.
   * @param args.fetch - A function that can be used to make an HTTP request.
   * @param args.policyOptions - Options to pass to `createServicePolicy`, which
   * is used to wrap each request. See {@link CreateServicePolicyOptions}.
   * `maxRetries` defaults to 0.
   */
  constructor({
    messenger,
    fetch: fetchFunction,
    policyOptions = {},
  }: TerminalApiServiceOptions) {
    super({
      name: terminalApiServiceName,
      messenger,
      policyOptions: { maxRetries: 0, ...policyOptions },
    });
    this.#fetch = fetchFunction;

    this.messenger.registerMethodActionHandlers(
      this,
      MESSENGER_EXPOSED_METHODS,
    );
  }

  /**
   * Fetches the market list. The response is cached for
   * `TERMINAL_API_CONFIG.CacheTtlMs`, and calls made while a request is in
   * flight share it.
   *
   * @param url - The market data URL.
   * @returns The market items, not yet validated.
   * @throws {HttpError} If the API responds with a non-2xx status.
   * @throws If the request times out or the body is not an array.
   */
  async fetchMarkets(url: string): Promise<Json[]> {
    return await this.fetchQuery({
      queryKey: [`${this.name}:fetchMarkets`, url],
      staleTime: TERMINAL_API_CONFIG.CacheTtlMs,
      gcTime: TERMINAL_API_CONFIG.CacheTtlMs,
      queryFn: async (): Promise<Json[]> => {
        const response = await this.#withTimeout(
          'Terminal API fetch timed out',
          async (signal) => await this.#get(url, signal),
        );
        if (!response.ok) {
          throw new HttpError(
            response.status,
            `Terminal API returned ${String(response.status)}: ${response.statusText}`,
          );
        }

        const body: Json = (await response.json()) as Json;
        if (!Array.isArray(body)) {
          throw new Error(
            `Terminal API returned non-array body: ${typeof body}`,
          );
        }
        return body;
      },
    });
  }

  /**
   * Fetches a global market snapshot. The response is not kept: the snapshot
   * carries its own expiry, which the caller enforces. Calls made while a
   * request is in flight share it.
   *
   * @param url - The snapshot URL, including its query string.
   * @param cacheGeneration - Callers that discard their cached snapshots
   * change this, so a request that was already in flight is not shared with
   * the requests made after the discard.
   * @returns The parsed snapshot, not yet validated.
   * @throws {HttpError} If the API responds with a non-2xx status.
   * @throws If the request times out, the body is over 1 MiB or is not JSON.
   */
  async fetchGlobalSnapshot(url: string, cacheGeneration = 0): Promise<Json> {
    return await this.fetchQuery({
      queryKey: [`${this.name}:fetchGlobalSnapshot`, url, cacheGeneration],
      staleTime: 0,
      gcTime: 0,
      queryFn: async (): Promise<Json> =>
        await this.#withTimeout(
          'Terminal global snapshot timed out',
          async (signal) => {
            const response = await this.#get(url, signal);
            if (!response.ok) {
              throw new HttpError(
                response.status,
                `Terminal global snapshot returned ${String(response.status)}: ${response.statusText}`,
              );
            }

            const declaredLength = response.headers?.get('content-length');
            if (
              declaredLength !== null &&
              declaredLength !== undefined &&
              /^\d+$/u.test(declaredLength) &&
              Number(declaredLength) >
                TERMINAL_GLOBAL_SNAPSHOT_MAX_PAYLOAD_BYTES
            ) {
              throw new Error('Terminal global snapshot payload exceeds 1 MiB');
            }
            // React Native fetch does not consistently expose a streaming
            // reader. Reject declared oversize bodies before allocation, then
            // enforce the same byte cap after text() for servers that omit
            // Content-Length.
            const text = await response.text();
            if (
              stringToBytes(text).byteLength >
              TERMINAL_GLOBAL_SNAPSHOT_MAX_PAYLOAD_BYTES
            ) {
              throw new Error('Terminal global snapshot payload exceeds 1 MiB');
            }
            try {
              return JSON.parse(text) as Json;
            } catch {
              throw new Error('Terminal global snapshot returned invalid JSON');
            }
          },
        ),
    });
  }

  /**
   * Makes a GET request.
   *
   * @param url - The URL to request.
   * @param signal - Aborts the request.
   * @returns The response.
   */
  async #get(url: string, signal: AbortSignal): Promise<Response> {
    return await this.#fetch(url, {
      method: 'GET',
      headers: { 'Content-Type': 'application/json' },
      signal,
    });
  }

  /**
   * Runs a request that is aborted after `TERMINAL_API_CONFIG.FetchTimeoutMs`.
   *
   * @param timeoutMessage - The error message when the request times out.
   * @param run - Performs the request with the signal to abort it.
   * @returns What `run` returns.
   */
  async #withTimeout<Result>(
    timeoutMessage: string,
    run: (signal: AbortSignal) => Promise<Result>,
  ): Promise<Result> {
    const controller = new AbortController();
    const timeoutId = setTimeout(
      () => controller.abort(new Error(timeoutMessage)),
      TERMINAL_API_CONFIG.FetchTimeoutMs,
    );
    try {
      return await run(controller.signal);
    } finally {
      clearTimeout(timeoutId);
    }
  }
}
