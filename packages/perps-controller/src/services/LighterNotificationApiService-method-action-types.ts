/**
 * This file is auto generated.
 * Do not edit manually.
 */

import type { LighterNotificationApiService } from './LighterNotificationApiService.js';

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
export type LighterNotificationApiServiceEnrollAccountAction = {
  type: `LighterNotificationApiService:enrollAccount`;
  handler: LighterNotificationApiService['enrollAccount'];
};

/**
 * Union of all LighterNotificationApiService action types.
 */
export type LighterNotificationApiServiceMethodActions =
  LighterNotificationApiServiceEnrollAccountAction;
