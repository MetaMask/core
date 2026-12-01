import { sign } from '@metamask/cryptography/ed25519';
import { stringToBytes } from '@metamask/utils';

import { toBase64Url } from '../encoding.js';
import {
  UKYC_KWIL_AUDIENCE,
  UKYC_STORAGE_ACCESS_TOKEN_AUDIENCE,
  UKYC_STORAGE_ACCESS_TOKEN_AUDIENCES,
  UKYC_STORAGE_ACCESS_TOKEN_VERSION,
} from './constants.js';
import type { UkycClientMaterial } from './deriveClientMaterial.js';

/**
 * Mints `storage_access_token` capabilities — the client-signed, scoped,
 * session-bound proofs that authorize UKYC storage operations. See the
 * architecture doc, section "Storage Authentication".
 *
 * The token is Ed25519 over RFC 8785 (JCS) canonical JSON of the payload. Only
 * the client holds the private `signing_key`, so only the client can mint a
 * token; a `read`/`write`-scoped token may then be handed to the Relay to
 * present, but `delete` is never delegated.
 */

/**
 * Storage operations a `storage_access_token` can authorize.
 */
export type UkycStorageOperation = 'read' | 'write' | 'delete';

/**
 * Who presents the token to UKYC storage. The Relay may only present
 * `read`/`write` tokens; `delete` is always client-presented.
 */
export type UkycTokenPresenter = 'client' | 'idos-relay';

/**
 * The signed `storage_access_token` payload. Field names are snake_case because
 * they are canonicalized and hashed exactly as they appear on the wire.
 */
export type UkycStorageAccessTokenPayload = {
  version: number;
  /** Every verifier that may accept the token, e.g. UKYC Storage and idOS Kwil. */
  aud: string[];
  // Wire-shape fields are snake_case; they are canonicalized and signed exactly
  // as they appear on the wire.
  /* eslint-disable @typescript-eslint/naming-convention */
  storage_id: string;
  signing_public_key: string;
  operations: UkycStorageOperation[];
  presenter: UkycTokenPresenter;
  /** UKYC session id. Required (and only present) when presenter is `idos-relay`. */
  session_id?: string;
  issued_at: string;
  expires_at: string;
  /* eslint-enable @typescript-eslint/naming-convention */
};

/**
 * The on-the-wire envelope: the payload plus its detached Ed25519 signature
 * (base64url) over the JCS canonicalization of the payload.
 */
export type UkycStorageAccessToken = {
  payload: UkycStorageAccessTokenPayload;
  signature: string;
};

/**
 * Inputs for minting a `storage_access_token`.
 */
export type SignStorageAccessTokenParams = {
  /** Client material derived from `local_user_secret`. */
  material: UkycClientMaterial;
  /** Operations the token authorizes. `delete` must be the sole operation. */
  operations: UkycStorageOperation[];
  /** Who will present the token. Defaults to `client`. */
  presenter?: UkycTokenPresenter;
  /** UKYC session id. Required when presenter is `idos-relay`. */
  sessionId?: string;
  /** Use only the UKYC Storage audience instead of the legacy dual audience. */
  storageOnly?: boolean;
  /** Token issue time. Defaults to now. */
  issuedAt?: Date;
  /** Token expiry. Must be strictly after `issuedAt`. */
  expiresAt: Date;
};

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

type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue | undefined };

/**
 * Serializes a JSON value to RFC 8785 (JCS) canonical form.
 *
 * Scope note: this implementation covers the JSON shapes used by UKYC token
 * payloads — objects, arrays, strings, integers, booleans, and null. Object
 * members are sorted by their UTF-16 code units (matching JS default string
 * ordering, which is what JCS requires) and `undefined` members are dropped.
 * Non-finite and non-integer numbers are rejected, since the payloads never
 * contain them and correct JCS number formatting for the general case is
 * intentionally out of scope here.
 *
 * @param value - The value to canonicalize.
 * @returns The canonical JSON string.
 */
export function canonicalizeJson(value: JsonValue): string {
  if (value === null) {
    return 'null';
  }

  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }

  if (typeof value === 'number') {
    if (!Number.isInteger(value)) {
      throw new Error(
        'UKYC: cannot canonicalize a non-integer number for JCS.',
      );
    }
    return JSON.stringify(value);
  }

  if (typeof value === 'string') {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(',')}]`;
  }

  const entries = Object.keys(value)
    .sort()
    .reduce<string[]>((acc, key) => {
      const child = value[key];
      if (child !== undefined) {
        acc.push(`${JSON.stringify(key)}:${canonicalizeJson(child)}`);
      }
      return acc;
    }, []);

  return `{${entries.join(',')}}`;
}

/**
 * Formats a date as RFC 3339 UTC with whole-second precision (e.g.
 * `2026-07-07T00:00:00Z`). `Date.prototype.toISOString` always emits
 * milliseconds (`...:00.000Z`); the `storage_access_token` wire format omits
 * fractional seconds, so the sub-second component is truncated (not rounded).
 *
 * @param date - The date to format.
 * @returns The RFC 3339 timestamp without fractional seconds.
 */
function toRfc3339Seconds(date: Date): string {
  return `${date.toISOString().slice(0, 19)}Z`;
}

/**
 * Builds and signs a `storage_access_token`.
 *
 * @param params - See {@link SignStorageAccessTokenParams}.
 * @returns The signed token envelope.
 */
export async function signStorageAccessToken(
  params: SignStorageAccessTokenParams,
): Promise<UkycStorageAccessToken> {
  const {
    material,
    operations,
    presenter = 'client',
    sessionId,
    storageOnly = false,
    issuedAt = new Date(),
    expiresAt,
  } = params;

  assertValidOperations(operations);

  if (expiresAt.getTime() <= issuedAt.getTime()) {
    throw new Error(
      'UKYC: storage_access_token expires_at must be after issued_at.',
    );
  }

  const isDelete = operations.includes('delete');

  if (presenter === 'idos-relay' && isDelete) {
    throw new Error(
      'UKYC: a delete-scoped storage_access_token cannot be delegated to the Relay.',
    );
  }

  if (presenter === 'idos-relay' && !sessionId) {
    throw new Error(
      'UKYC: a Relay-presented storage_access_token requires a session_id.',
    );
  }

  const payload: UkycStorageAccessTokenPayload = {
    version: UKYC_STORAGE_ACCESS_TOKEN_VERSION,
    aud: storageOnly
      ? [UKYC_STORAGE_ACCESS_TOKEN_AUDIENCE]
      : [...UKYC_STORAGE_ACCESS_TOKEN_AUDIENCES],
    storage_id: toBase64Url(material.storageId),
    signing_public_key: toBase64Url(material.signingPublicKey),
    operations,
    presenter,
    issued_at: toRfc3339Seconds(issuedAt),
    expires_at: toRfc3339Seconds(expiresAt),
  };

  // Only bind session_id for Relay-presented tokens; omit the key entirely for
  // client-presented tokens so it does not appear in the canonicalized payload.
  if (presenter === 'idos-relay') {
    payload.session_id = sessionId;
  }

  return await signPayload(material.signingKey, payload);
}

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

/**
 * Signs the JCS serialization of a token payload with the user's Ed25519 key.
 *
 * @param signingKey - The private signing key.
 * @param payload - The claims to sign.
 * @returns The signed token envelope.
 */
async function signPayload<Payload extends JsonValue>(
  signingKey: UkycClientMaterial['signingKey'],
  payload: Payload,
): Promise<{ payload: Payload; signature: string }> {
  const message = stringToBytes(canonicalizeJson(payload));
  const signature = await sign(signingKey, message);

  return {
    payload,
    signature: toBase64Url(signature),
  };
}

/**
 * Serializes a signed storage token to a compact string for header transport
 * (`Authorization: AccessToken <token>`, see `UKYC_CAPABILITY_AUTH_SCHEME`). The
 * complete envelope is base64url-encoded; the private `signing_key` is never
 * included.
 *
 * @param token - The signed token envelope.
 * @returns The base64url-encoded envelope string.
 */
export function encodeStorageAccessTokenForHeader(
  token: UkycStorageAccessToken,
): string {
  return encodeSignedToken(token);
}

/**
 * Encodes a signed storage or idOS action token as base64url JSON.
 *
 * @param token - The signed token envelope.
 * @returns The base64url-encoded envelope string.
 */
export function encodeSignedToken(
  token: UkycStorageAccessToken | IdosActionToken,
): string {
  return toBase64Url(stringToBytes(JSON.stringify(token)));
}

/**
 * Validates that an operations list is one storage understands: a non-empty set
 * of `read`/`write`, or exactly `['delete']`. `delete` is never combined with
 * other operations.
 *
 * @param operations - The requested operations.
 */
function assertValidOperations(operations: UkycStorageOperation[]): void {
  if (operations.length === 0) {
    throw new Error(
      'UKYC: storage_access_token requires at least one operation.',
    );
  }

  const unique = new Set(operations);

  if (unique.size !== operations.length) {
    throw new Error('UKYC: storage_access_token operations must be unique.');
  }

  if (unique.has('delete') && operations.length > 1) {
    throw new Error(
      'UKYC: a delete-scoped storage_access_token must contain only "delete".',
    );
  }
}
