import { sign } from '@metamask/cryptography/ed25519';
import { stringToBytes } from '@metamask/utils';

import { toBase64Url } from '../encoding.js';
import { UKYC_TOKEN_OPERATIONS } from './constants.js';
import type { UkycClientMaterial } from './deriveClientMaterial.js';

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
export function toRfc3339Seconds(date: Date): string {
  return `${date.toISOString().slice(0, 19)}Z`;
}

/**
 * Signs the JCS serialization of a token payload with the user's Ed25519 key.
 *
 * @param signingKey - The private signing key.
 * @param payload - The claims to sign.
 * @returns The signed token envelope.
 */
export async function signPayload<Payload extends JsonValue>(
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
 * Encodes a signed storage or idOS action token as base64url JSON.
 *
 * @param token - The signed token envelope.
 * @returns The base64url-encoded envelope string.
 */
export function encodeSignedToken(token: {
  payload: JsonValue;
  signature: string;
}): string {
  return toBase64Url(stringToBytes(JSON.stringify(token)));
}

/**
 * Validates that an operations list is one storage understands: a non-empty set
 * of `read`/`write`, or exactly `['delete']`. `delete` is never combined with
 * other operations.
 *
 * @param operations - The requested operations.
 */
export function assertValidOperations(operations: readonly string[]): void {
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

  for (const operation of operations) {
    if (!UKYC_TOKEN_OPERATIONS.includes(operation)) {
      throw new Error('UKYC: token contains an unsupported operation.');
    }
  }
}
