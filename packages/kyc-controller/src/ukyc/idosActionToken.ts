import { toBase64Url } from '../encoding.js';
import { UKYC_KWIL_AUDIENCE } from './constants.js';
import type { UkycClientMaterial } from './deriveClientMaterial.js';
import type { UkycStorageOperation } from './storageAccessToken.js';
import {
  assertValidOperations,
  signPayload,
  toRfc3339Seconds,
} from './tokenSigning.js';

type IdosActionTokenPayload = {
  version: 1;
  aud: [typeof UKYC_KWIL_AUDIENCE];
  /* eslint-disable @typescript-eslint/naming-convention */
  signing_public_key: string;
  operations: UkycStorageOperation[];
  act: { sub: string };
  issued_at: string;
  expires_at: string;
  /* eslint-enable @typescript-eslint/naming-convention */
};

type IdosActionToken = {
  payload: IdosActionTokenPayload;
  signature: string;
};

type SignIdosActionTokenParams = {
  material: UkycClientMaterial;
  inserterId: string;
  operations: readonly UkycStorageOperation[];
  issuedAt?: Date;
  expiresAt: Date;
};

/**
 * Validates the canonical lowercase UUID spelling without restricting the version.
 *
 * @param inserterId - The idOS Relay inserter ID.
 */
export function assertValidIdosRelayInserterId(inserterId: string): void {
  if (
    typeof inserterId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(
      inserterId,
    )
  ) {
    throw new Error(
      'UKYC: idOS Relay inserter ID must be a canonical lowercase UUID.',
    );
  }
}

/**
 * Signs a draft idOS Kwil action token scoped to a Relay inserter.
 *
 * @param params - The client material, inserter ID, operations, and validity window.
 * @returns The signed token envelope.
 */
export async function signIdosActionToken(
  params: SignIdosActionTokenParams,
): Promise<IdosActionToken> {
  const {
    material,
    inserterId,
    operations,
    issuedAt = new Date(),
    expiresAt,
  } = params;
  assertValidIdosRelayInserterId(inserterId);

  if (!Array.isArray(operations)) {
    throw new Error('UKYC: idOS action token requires an operations array.');
  }
  const scopedOperations = Array.from<UkycStorageOperation>(operations);
  assertValidOperations(scopedOperations);
  if (
    scopedOperations.some(
      (operation) =>
        operation !== 'read' && operation !== 'write' && operation !== 'delete',
    )
  ) {
    throw new Error(
      'UKYC: idOS action token contains an unsupported operation.',
    );
  }

  const issuedAtSeconds = toRfc3339Seconds(issuedAt);
  const expiresAtSeconds = toRfc3339Seconds(expiresAt);
  if (!/^\d{4}-/u.test(issuedAtSeconds) || !/^\d{4}-/u.test(expiresAtSeconds)) {
    throw new RangeError(
      'UKYC: idOS action token timestamps must have RFC 3339 years.',
    );
  }
  // Fixed-width UTC timestamps compare in chronological order.
  if (expiresAtSeconds <= issuedAtSeconds) {
    throw new Error(
      'UKYC: idOS action token expires_at must be after issued_at.',
    );
  }

  const payload: IdosActionTokenPayload = {
    version: 1,
    aud: [UKYC_KWIL_AUDIENCE],
    signing_public_key: toBase64Url(material.signingPublicKey),
    operations: scopedOperations,
    act: { sub: inserterId },
    issued_at: issuedAtSeconds,
    expires_at: expiresAtSeconds,
  };

  return await signPayload(material.signingKey, payload);
}
