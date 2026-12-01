import { base64ToBytes } from '@metamask/utils';
import { ed25519 } from '@noble/curves/ed25519';
import { describe, expect, it, beforeAll } from 'vitest';

import {
  UKYC_LOCAL_USER_SECRET_SIZE_BYTES,
  UKYC_STORAGE_ACCESS_TOKEN_VERSION,
} from './constants.js';
import { deriveClientMaterial } from './deriveClientMaterial.js';
import type { UkycClientMaterial } from './deriveClientMaterial.js';
import {
  assertValidIdosRelayInserterId,
  canonicalizeJson,
  encodeSignedToken,
  encodeStorageAccessTokenForHeader,
  signIdosActionToken,
  signStorageAccessToken,
} from './storageAccessToken.js';
import type { UkycStorageOperation } from './storageAccessToken.js';

const LOCAL_USER_SECRET = new Uint8Array(
  UKYC_LOCAL_USER_SECRET_SIZE_BYTES,
).fill(42);
let MATERIAL: UkycClientMaterial;

const ISSUED_AT = new Date('2026-07-07T00:00:00.000Z');
const EXPIRES_AT = new Date('2026-07-07T04:00:00.000Z');
const INSERTER_ID = 'abcdef01-2345-f678-9abc-def012345678';

/**
 * Decodes an unpadded base64url string back to bytes.
 *
 * @param value - The base64url string.
 * @returns The decoded bytes.
 */
function fromBase64Url(value: string): Uint8Array {
  const padded = value.padEnd(Math.ceil(value.length / 4) * 4, '=');
  return base64ToBytes(padded.replace(/-/gu, '+').replace(/_/gu, '/'));
}

describe('UKYC canonicalizeJson', () => {
  it('sorts object keys by code unit', () => {
    expect(canonicalizeJson({ b: 1, a: 2, c: 3 })).toBe('{"a":2,"b":1,"c":3}');
  });

  it('preserves array order and emits no whitespace', () => {
    expect(canonicalizeJson({ z: [3, 2, 1], a: 'x' })).toBe(
      '{"a":"x","z":[3,2,1]}',
    );
  });

  it('drops undefined members', () => {
    expect(canonicalizeJson({ a: 1, b: undefined, c: 2 })).toBe(
      '{"a":1,"c":2}',
    );
  });

  it('serializes primitives', () => {
    expect(canonicalizeJson(null)).toBe('null');
    expect(canonicalizeJson(true)).toBe('true');
    expect(canonicalizeJson(false)).toBe('false');
    expect(canonicalizeJson('hi')).toBe('"hi"');
    expect(canonicalizeJson(7)).toBe('7');
  });

  it('rejects non-integer numbers', () => {
    expect(() => canonicalizeJson(1.5)).toThrow('non-integer');
  });
});

describe('UKYC signStorageAccessToken', () => {
  beforeAll(async () => {
    MATERIAL = await deriveClientMaterial(LOCAL_USER_SECRET);
  });

  it('mints a client-presented token with the expected payload', async () => {
    const token = await signStorageAccessToken({
      material: MATERIAL,
      operations: ['delete'],
      issuedAt: ISSUED_AT,
      expiresAt: EXPIRES_AT,
    });

    expect(token.payload).toStrictEqual({
      version: UKYC_STORAGE_ACCESS_TOKEN_VERSION,
      aud: ['metamask:user-storage:ukyc', 'idos:kwil'],
      storage_id: expect.stringMatching(/^[A-Za-z0-9_-]+$/u),
      signing_public_key: expect.stringMatching(/^[A-Za-z0-9_-]+$/u),
      operations: ['delete'],
      presenter: 'client',
      issued_at: '2026-07-07T00:00:00Z',
      expires_at: '2026-07-07T04:00:00Z',
    });
    expect(token.payload).not.toHaveProperty('session_id');
  });

  it('formats timestamps as RFC 3339 with whole seconds, truncating sub-second precision', async () => {
    const token = await signStorageAccessToken({
      material: MATERIAL,
      operations: ['read'],
      issuedAt: new Date('2026-07-07T00:00:00.715Z'),
      expiresAt: new Date('2026-07-07T04:00:00.999Z'),
    });

    expect(token.payload.issued_at).toBe('2026-07-07T00:00:00Z');
    expect(token.payload.expires_at).toBe('2026-07-07T04:00:00Z');
  });

  it.each([
    { storageOnly: false, aud: ['metamask:user-storage:ukyc', 'idos:kwil'] },
    { storageOnly: true, aud: ['metamask:user-storage:ukyc'] },
  ])(
    'binds the expected audience when storageOnly is $storageOnly',
    async ({ storageOnly, aud }) => {
      const token = await signStorageAccessToken({
        material: MATERIAL,
        operations: ['read', 'write'],
        presenter: 'idos-relay',
        sessionId: 'session-1',
        storageOnly,
        issuedAt: ISSUED_AT,
        expiresAt: EXPIRES_AT,
      });

      const encoder = new TextEncoder();
      const message = encoder.encode(canonicalizeJson(token.payload));
      const tamperedMessage = encoder.encode(
        canonicalizeJson({ ...token.payload, aud: [] }),
      );
      const signature = fromBase64Url(token.signature);

      expect(token.payload.aud).toStrictEqual(aud);
      expect(
        ed25519.verify(signature, message, MATERIAL.signingPublicKey),
      ).toBe(true);
      expect(
        ed25519.verify(signature, tamperedMessage, MATERIAL.signingPublicKey),
      ).toBe(false);
    },
  );

  it('binds session_id for Relay-presented tokens', async () => {
    const token = await signStorageAccessToken({
      material: MATERIAL,
      operations: ['read'],
      presenter: 'idos-relay',
      sessionId: 'session-42',
      issuedAt: ISSUED_AT,
      expiresAt: EXPIRES_AT,
    });

    expect(token.payload.session_id).toBe('session-42');
    expect(token.payload.presenter).toBe('idos-relay');
  });

  it('is deterministic for the same inputs', async () => {
    const params = {
      material: MATERIAL,
      operations: ['read' as const],
      issuedAt: ISSUED_AT,
      expiresAt: EXPIRES_AT,
    };

    expect(await signStorageAccessToken(params)).toStrictEqual(
      await signStorageAccessToken(params),
    );
  });

  it('rejects a Relay presenter without a session_id', async () => {
    await expect(
      signStorageAccessToken({
        material: MATERIAL,
        operations: ['read'],
        presenter: 'idos-relay',
        issuedAt: ISSUED_AT,
        expiresAt: EXPIRES_AT,
      }),
    ).rejects.toThrow('requires a session_id');
  });

  it('rejects delegating a delete token to the Relay', async () => {
    await expect(
      signStorageAccessToken({
        material: MATERIAL,
        operations: ['delete'],
        presenter: 'idos-relay',
        sessionId: 'session-1',
        issuedAt: ISSUED_AT,
        expiresAt: EXPIRES_AT,
      }),
    ).rejects.toThrow('cannot be delegated to the Relay');
  });

  it('rejects delete combined with other operations', async () => {
    await expect(
      signStorageAccessToken({
        material: MATERIAL,
        operations: ['delete', 'read'],
        issuedAt: ISSUED_AT,
        expiresAt: EXPIRES_AT,
      }),
    ).rejects.toThrow('must contain only "delete"');
  });

  it('rejects an empty operations list', async () => {
    await expect(
      signStorageAccessToken({
        material: MATERIAL,
        operations: [],
        issuedAt: ISSUED_AT,
        expiresAt: EXPIRES_AT,
      }),
    ).rejects.toThrow('at least one operation');
  });

  it('rejects duplicate operations', async () => {
    await expect(
      signStorageAccessToken({
        material: MATERIAL,
        operations: ['read', 'read'],
        issuedAt: ISSUED_AT,
        expiresAt: EXPIRES_AT,
      }),
    ).rejects.toThrow('must be unique');
  });

  it('rejects an expiry at or before issued_at', async () => {
    await expect(
      signStorageAccessToken({
        material: MATERIAL,
        operations: ['read'],
        issuedAt: EXPIRES_AT,
        expiresAt: EXPIRES_AT,
      }),
    ).rejects.toThrow('expires_at must be after issued_at');
  });

  it('defaults issuedAt to now when omitted', async () => {
    const token = await signStorageAccessToken({
      material: MATERIAL,
      operations: ['read'],
      expiresAt: new Date(Date.now() + 60_000),
    });

    expect(token.payload.issued_at).toStrictEqual(expect.any(String));
  });
});

describe('UKYC assertValidIdosRelayInserterId', () => {
  it('does not coerce non-strings to UUIDs', () => {
    const inserterId = { toString: (): string => INSERTER_ID };

    expect(() =>
      assertValidIdosRelayInserterId(inserterId as unknown as string),
    ).toThrow('lowercase UUID');
  });
});

describe('UKYC signIdosActionToken', () => {
  const params = {
    inserterId: INSERTER_ID,
    operations: ['read', 'write'] as const,
    issuedAt: ISSUED_AT,
    expiresAt: EXPIRES_AT,
  };

  beforeAll(async () => {
    MATERIAL = await deriveClientMaterial(LOCAL_USER_SECRET);
  });

  it('encodes only the draft Kwil action claims in a base64url envelope', async () => {
    const token = await signIdosActionToken({
      ...params,
      material: MATERIAL,
      issuedAt: new Date('2026-07-07T00:00:00.715Z'),
      expiresAt: new Date('2026-07-07T04:00:00.999Z'),
    });

    const header = encodeSignedToken(token);

    expect(header).toMatch(/^[A-Za-z0-9_-]+$/u);
    expect(
      JSON.parse(new TextDecoder().decode(fromBase64Url(header))),
    ).toStrictEqual({
      payload: {
        version: 1,
        aud: ['idos:kwil'],
        signing_public_key: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/u),
        operations: ['read', 'write'],
        act: { sub: INSERTER_ID },
        issued_at: '2026-07-07T00:00:00Z',
        expires_at: '2026-07-07T04:00:00Z',
      },
      signature: expect.stringMatching(/^[A-Za-z0-9_-]{86}$/u),
    });
  });

  it.each([
    { scope: 'session', operations: ['read', 'write'] },
    { scope: 'deletion', operations: ['delete'] },
  ] as const)(
    'signs the canonical $scope payload with the user key and binds the inserter ID',
    async ({ operations }) => {
      const request = { ...params, material: MATERIAL, operations };
      const token = await signIdosActionToken(request);
      const signature = fromBase64Url(token.signature);
      const publicKey = fromBase64Url(token.payload.signing_public_key);
      expect(publicKey).toStrictEqual(MATERIAL.signingPublicKey);

      // Put the fixture's claims in JCS order independently of the signer.
      const canonicalPayload = {
        act: { sub: INSERTER_ID },
        aud: ['idos:kwil'],
        expires_at: '2026-07-07T04:00:00Z',
        issued_at: '2026-07-07T00:00:00Z',
        operations,
        signing_public_key: token.payload.signing_public_key,
        version: 1,
      };
      const encoder = new TextEncoder();
      const message = encoder.encode(JSON.stringify(canonicalPayload));
      const tamperedMessage = encoder.encode(
        JSON.stringify({
          ...canonicalPayload,
          act: { sub: 'abcdef01-2345-f678-9abc-def012345679' },
        }),
      );

      expect(token.payload).toStrictEqual(canonicalPayload);
      expect(ed25519.verify(signature, message, publicKey)).toBe(true);
      expect(ed25519.verify(signature, tamperedMessage, publicKey)).toBe(false);
    },
  );

  it('keeps the signed operations when the input array changes', async () => {
    const operations: UkycStorageOperation[] = ['read'];
    const request = { ...params, material: MATERIAL, operations };
    const pendingToken = signIdosActionToken(request);
    operations[0] = 'write';

    expect((await pendingToken).payload.operations).toStrictEqual(['read']);
  });

  it.each([
    { operations: [], error: 'at least one operation' },
    { operations: ['read', 'read'], error: 'must be unique' },
    { operations: ['delete', 'write'], error: 'must contain only "delete"' },
    { operations: ['unknown'], error: 'unsupported operation' },
    { operations: [null], error: 'unsupported operation' },
    {
      operations: new Array<UkycStorageOperation>(1),
      error: 'unsupported operation',
    },
    { operations: 'read', error: 'operations array' },
  ])('rejects malformed operations ($error)', async ({ operations, error }) => {
    const request = {
      ...params,
      material: MATERIAL,
      operations: operations as readonly UkycStorageOperation[],
    };
    await expect(signIdosActionToken(request)).rejects.toThrow(error);
  });

  it.each(['', 'not-a-uuid', INSERTER_ID.toUpperCase(), `${INSERTER_ID}\n`])(
    'rejects a noncanonical inserter ID (%j)',
    async (inserterId) => {
      await expect(
        signIdosActionToken({ ...params, material: MATERIAL, inserterId }),
      ).rejects.toThrow('lowercase UUID');
    },
  );

  it.each(['issuedAt', 'expiresAt'] as const)(
    'rejects an invalid %s',
    async (field) => {
      await expect(
        signIdosActionToken({
          ...params,
          material: MATERIAL,
          [field]: new Date(NaN),
        }),
      ).rejects.toThrow(RangeError);
    },
  );

  it('rejects a date outside the RFC 3339 year range', async () => {
    await expect(
      signIdosActionToken({
        ...params,
        material: MATERIAL,
        expiresAt: new Date('+010000-01-01T00:00:00.000Z'),
      }),
    ).rejects.toThrow('RFC 3339');
  });

  it.each([
    new Date('2026-07-06T23:59:59.999Z'),
    ISSUED_AT,
    new Date('2026-07-07T00:00:00.999Z'),
  ])(
    'rejects an expiry not after issuance at whole-second precision (%s)',
    async (expiresAt) => {
      await expect(
        signIdosActionToken({ ...params, material: MATERIAL, expiresAt }),
      ).rejects.toThrow('expires_at must be after issued_at');
    },
  );

  it('defaults issuedAt to now when omitted', async () => {
    const before = Math.floor(Date.now() / 1000);
    const token = await signIdosActionToken({
      inserterId: INSERTER_ID,
      operations: ['read', 'write'],
      material: MATERIAL,
      expiresAt: new Date(Date.now() + 60_000),
    });

    const issuedAt = Date.parse(token.payload.issued_at) / 1000;
    expect(issuedAt).toBeGreaterThanOrEqual(before);
    expect(issuedAt).toBeLessThanOrEqual(Math.floor(Date.now() / 1000));
  });
});

describe('UKYC encodeStorageAccessTokenForHeader', () => {
  beforeAll(async () => {
    MATERIAL = await deriveClientMaterial(LOCAL_USER_SECRET);
  });

  it('encodes the envelope as unpadded base64url that round-trips', async () => {
    const token = await signStorageAccessToken({
      material: MATERIAL,
      operations: ['read'],
      issuedAt: ISSUED_AT,
      expiresAt: EXPIRES_AT,
    });

    const header = encodeStorageAccessTokenForHeader(token);

    expect(header).toMatch(/^[A-Za-z0-9_-]+$/u);
    expect(
      JSON.parse(new TextDecoder().decode(fromBase64Url(header))),
    ).toStrictEqual(token);
  });
});
