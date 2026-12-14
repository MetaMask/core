import type { KycConsentDocument, KycConsentRecord } from './types.js';

/**
 * Maps accepted disclaimer records onto unconsented catalog documents.
 *
 * @param documents - Catalog documents for one consent category.
 * @param accepted - Accepted `{ key, version }` records from the caller.
 * @returns Consent records to POST, omitting already-consented documents.
 */
export function consentRecordsFromAcceptedList(
  documents: KycConsentDocument[],
  accepted: KycConsentRecord[],
): KycConsentRecord[] {
  if (accepted.length === 0) {
    return [];
  }
  const acceptedKeys = new Set(
    accepted.map((record) => `${record.key}:${record.version}`),
  );
  return documents
    .filter(
      (document) =>
        !document.consented &&
        acceptedKeys.has(`${document.key}:${document.version}`),
    )
    .map(({ key, version }) => ({ key, version }));
}

/**
 * Whether recording session disclaimers failed because those document
 * versions were already consented for the session (`409 Conflict`).
 *
 * @param error - The caught error.
 * @returns `true` when the error is an HTTP 409.
 */
export function isConsentConflictError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    typeof (error as { httpStatus?: unknown }).httpStatus === 'number' &&
    (error as { httpStatus: number }).httpStatus === 409
  );
}
