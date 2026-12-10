/**
 * This file is auto generated.
 * Do not edit manually.
 */

import type { TerminalApiService } from './TerminalApiService.js';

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
export type TerminalApiServiceFetchMarketsAction = {
  type: `TerminalApiService:fetchMarkets`;
  handler: TerminalApiService['fetchMarkets'];
};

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
export type TerminalApiServiceFetchGlobalSnapshotAction = {
  type: `TerminalApiService:fetchGlobalSnapshot`;
  handler: TerminalApiService['fetchGlobalSnapshot'];
};

/**
 * Union of all TerminalApiService action types.
 */
export type TerminalApiServiceMethodActions =
  | TerminalApiServiceFetchMarketsAction
  | TerminalApiServiceFetchGlobalSnapshotAction;
