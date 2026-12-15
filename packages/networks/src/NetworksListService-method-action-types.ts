/**
 * This file is auto generated.
 * Do not edit manually.
 */

import type { NetworksListService } from './NetworksListService.js';

/**
 * Lists networks. Without a policy, returns the composite: every chain the
 * user has configured plus the featured, active registry chains, in registry
 * priority order. With a policy, applies the shared rules and returns the
 * view.
 *
 * @param policy - What the view shows. Omit only for infrastructure
 * consumers that need every state.
 * @returns The composite list, or the derived view.
 */
export type NetworksListServiceListNetworksAction = {
  type: `NetworksListService:listNetworks`;
  handler: NetworksListService['listNetworks'];
};

/**
 * Union of all NetworksListService action types.
 */
export type NetworksListServiceMethodActions =
  NetworksListServiceListNetworksAction;
