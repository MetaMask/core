/**
 * This file is auto generated.
 * Do not edit manually.
 */

import type { WebSocketHealthService } from './WebSocketHealthService.js';

/**
 * Start observing a domain, or replace the policy of a domain that is
 * already observed.
 *
 * The first registration listens to `system-notifications.v1.<domain>` and
 * starts with every chain `unknown`. No subscription is opened: the gateway
 * sends the notifications once a consumer subscribes to a channel of the
 * domain.
 *
 * A domain has one policy. Registering it again replaces the policy and
 * keeps the health seen so far. Recommendations that differ under the new
 * policy are published after the usual debounce and jitter.
 *
 * @param options - The domain and its policy.
 * @param options.domain - The domain, for example `account-activity.v1`.
 * @param options.policy - The intervals and jitter for the domain.
 */
export type WebSocketHealthServiceRegisterDomainAction = {
  type: `WebSocketHealthService:registerDomain`;
  handler: WebSocketHealthService['registerDomain'];
};

/**
 * Get the recommendation for one chain of a domain, as last published.
 *
 * @param options - What to look up.
 * @param options.domain - A registered domain.
 * @param options.chainId - The chain, as the gateway names it (for example
 * `eip155:1`). Leave it out for a domain that is not split by chain, or to
 * get the recommendation for chains the gateway has not reported.
 * @returns The recommendation. A chain the gateway has not reported gets
 * health `unknown`.
 * @throws If the domain is not registered.
 */
export type WebSocketHealthServiceGetDeliveryAction = {
  type: `WebSocketHealthService:getDelivery`;
  handler: WebSocketHealthService['getDelivery'];
};

/**
 * Get every recommendation of a domain, as last published.
 *
 * @param domain - A registered domain.
 * @returns The connection state, one recommendation per reported chain,
 * and the recommendation for every other chain.
 * @throws If the domain is not registered.
 */
export type WebSocketHealthServiceGetDomainDeliveryAction = {
  type: `WebSocketHealthService:getDomainDelivery`;
  handler: WebSocketHealthService['getDomainDelivery'];
};

/**
 * Union of all WebSocketHealthService action types.
 */
export type WebSocketHealthServiceMethodActions =
  | WebSocketHealthServiceRegisterDomainAction
  | WebSocketHealthServiceGetDeliveryAction
  | WebSocketHealthServiceGetDomainDeliveryAction;
