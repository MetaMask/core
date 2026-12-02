import { ed25519 } from '@noble/curves/ed25519';
import { beforeAll, describe, expect, it } from 'vitest';

import { base64UrlToBytes } from '../encoding.js';
import { UKYC_LOCAL_USER_SECRET_SIZE_BYTES } from './constants.js';
import { deriveClientMaterial } from './deriveClientMaterial.js';
import type { UkycClientMaterial } from './deriveClientMaterial.js';
import {
  assertValidIdosRelayInserterId,
  signIdosActionToken,
} from './idosActionToken.js';
import type { UkycStorageOperation } from './storageAccessToken.js';
import { encodeSignedToken } from './tokenSigning.js';

const LOCAL_USER_SECRET = new Uint8Array(
  UKYC_LOCAL_USER_SECRET_SIZE_BYTES,
).fill(42);
let MATERIAL: UkycClientMaterial;

const ISSUED_AT = new Date('2026-07-07T00:00:00.000Z');
const EXPIRES_AT = new Date('2026-07-07T04:00:00.000Z');
const INSERTER_ID = 'abcdef01-2345-f678-9abc-def012345678';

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
      JSON.parse(new TextDecoder().decode(base64UrlToBytes(header))),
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
      const signature = base64UrlToBytes(token.signature);
      const publicKey = base64UrlToBytes(token.payload.signing_public_key);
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
