/**
 * This file is auto generated.
 * Do not edit manually.
 */

import type { ProfileMetricsService } from './ProfileMetricsService.js';

/**
 * Fetch single-use nonces from the auth API, one per identifier.
 *
 * Requests larger than {@link MAX_NONCE_BATCH_SIZE} are split into multiple
 * `POST /api/v2/nonce/batch` calls fired in parallel; the resulting maps are
 * merged into a single record. Each chunk independently goes through the
 * service policy (retry, circuit-breaker, degraded).
 *
 * Nonces are single-use, so concurrent calls with identical arguments are
 * not deduplicated: every call, and every chunk, makes its own request.
 *
 * If any chunk ultimately fails, the whole call rejects so the caller can
 * soft-degrade the entire entropy-source batch consistently.
 *
 * The returned record is keyed by the auth API's echoed `identifier` field
 * (`response[i].identifier -> response[i].nonce`). The call asserts that
 * the response identifier set is exactly the requested set; any mismatch
 * (missing, extra, or duplicated identifier) causes the chunk to throw so
 * the caller never silently proceeds with partial nonces.
 *
 * @param data - The identifiers to mint nonces for, plus the optional
 * entropy source ID used to scope the bearer token.
 * @returns A map of identifier -> nonce.
 * @throws {RangeError} if no identifiers are provided.
 */
export type ProfileMetricsServiceFetchNoncesAction = {
  type: `ProfileMetricsService:fetchNonces`;
  handler: ProfileMetricsService['fetchNonces'];
};

/**
 * Fetch verified accounts for an entropy source.
 *
 * @param entropySourceId - The entropy source ID used to resolve the bearer token.
 * Omit or pass `null` to use the primary SRP.
 * @returns Verified account addresses and scopes.
 */
export type ProfileMetricsServiceFetchVerifiedAccountsAction = {
  type: `ProfileMetricsService:fetchVerifiedAccounts`;
  handler: ProfileMetricsService['fetchVerifiedAccounts'];
};

/**
 * Submit metrics to the API.
 *
 * The request is never retried, because proof payloads embed single-use
 * nonces.
 *
 * @param data - The data to send in the metrics update request.
 */
export type ProfileMetricsServiceSubmitMetricsAction = {
  type: `ProfileMetricsService:submitMetrics`;
  handler: ProfileMetricsService['submitMetrics'];
};

/**
 * Union of all ProfileMetricsService action types.
 */
export type ProfileMetricsServiceMethodActions =
  | ProfileMetricsServiceFetchNoncesAction
  | ProfileMetricsServiceFetchVerifiedAccountsAction
  | ProfileMetricsServiceSubmitMetricsAction;
