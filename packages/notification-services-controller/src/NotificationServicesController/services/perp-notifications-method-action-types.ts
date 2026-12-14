/**
 * This file is auto generated.
 * Do not edit manually.
 */

import type { PerpNotificationsService } from './perp-notifications.js';

/**
 * Sends a perp order to the Perps API to create a perp order notification
 * subscription. The request is a write, so it is not retried.
 *
 * @param bearerToken - JWT for authentication.
 * @param orderInput - The order input.
 * @throws {HttpError} If the API responds with a non-2xx status.
 */
export type PerpNotificationsServiceCreatePerpOrderNotificationAction = {
  type: `PerpNotificationsService:createPerpOrderNotification`;
  handler: PerpNotificationsService['createPerpOrderNotification'];
};

/**
 * Union of all PerpNotificationsService action types.
 */
export type PerpNotificationsServiceMethodActions =
  PerpNotificationsServiceCreatePerpOrderNotificationAction;
