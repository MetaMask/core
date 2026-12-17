import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MessengerActions,
  MessengerEvents,
  MockAnyNamespace,
} from '@metamask/messenger';
import nock from 'nock';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getKycKalshiErrorCode, KycApiError } from './KycApiError.js';
import type { EncryptionSchema, KycServiceMessenger } from './KycService.js';
import { KycService } from './KycService.js';

const MOCK_API_URL = 'https://kyc-api.dev-api.cx.metamask.io';
const MOCK_IDOS_ENCLAVE_URL = 'https://idos-enclave.dev-api.cx.metamask.io';
const MOCK_IDOS_RELAY_URL = 'https://idos-relay.dev-api.cx.metamask.io';
const SESSION_CLIENT_PUBLIC_KEY = 'session-client-public-key';
const RESIDENCE_COUNTRY = 'USA';
const AAL2_TOKEN = 'aal2-token';

const services: KycService[] = [];

describe('KycService', () => {
  afterEach(() => {
    nock.cleanAll();
    for (const service of services) {
      service.destroy();
    }
    services.length = 0;
  });

  describe('constructor', () => {
    it('falls back to the native fetch when no fetch is injected', async () => {
      const disclaimers = [
        { id: '1', display_name: 'Terms', url: 'https://t' },
      ];
      nock(MOCK_API_URL)
        .get('/vendors/moonpay/disclaimers')
        .query({ country: 'USA' })
        .reply(200, disclaimers);
      const { service } = getService({ omitFetch: true });

      expect(
        await service.fetchVendorDisclaimers({ country: 'USA' }),
      ).toStrictEqual(disclaimers);
    });

    it('throws when fetch is not globally available and not provided', () => {
      vi.stubGlobal('fetch', undefined);

      const rootMessenger: RootMessenger = new Messenger({
        namespace: MOCK_ANY_NAMESPACE,
      });
      const messenger: KycServiceMessenger = new Messenger({
        namespace: 'KycService',
        parent: rootMessenger,
      });

      expect(
        () =>
          new KycService({
            messenger,
            baseUrl: MOCK_API_URL,
          }),
      ).toThrow(
        'fetch is not available globally and was not provided in options',
      );
    });
  });

  describe('getGeoCountry', () => {
    it('maps the geolocation to an ISO alpha-3 country code', async () => {
      const { service } = getService({ geolocation: 'US-NY' });
      expect(await service.getGeoCountry()).toBe('USA');
    });

    it('throws when the location is unknown', async () => {
      const { service } = getService({ geolocation: 'UNKNOWN' });
      await expect(service.getGeoCountry()).rejects.toThrow(
        /Unable to determine country/u,
      );
    });

    it('throws when the country cannot be mapped to alpha-3', async () => {
      const { service } = getService({ geolocation: 'ZZ' });
      await expect(service.getGeoCountry()).rejects.toThrow(
        /Unable to map country code "ZZ"/u,
      );
    });

    it('throws when the location resolves to a nullish value', async () => {
      const { service } = getService({ geolocation: null });
      await expect(service.getGeoCountry()).rejects.toThrow(
        /Unable to determine country/u,
      );
    });

    it('constructs with the default service policy options', async () => {
      const { service } = getService({
        defaultPolicy: true,
        geolocation: 'US',
      });
      expect(await service.getGeoCountry()).toBe('USA');
    });
  });

  describe('fetchVendorDisclaimers', () => {
    it('returns the disclaimers for a country', async () => {
      const disclaimers = [
        { id: '1', display_name: 'Terms', url: 'https://t' },
      ];
      nock(MOCK_API_URL)
        .get('/vendors/moonpay/disclaimers')
        .query({ country: 'USA' })
        .reply(200, disclaimers);
      const { service } = getService();

      expect(
        await service.fetchVendorDisclaimers({ country: 'USA' }),
      ).toStrictEqual(disclaimers);
    });

    it('throws on a malformed response', async () => {
      nock(MOCK_API_URL)
        .get('/vendors/moonpay/disclaimers')
        .query({ country: 'USA' })
        .reply(200, [{ id: 1 }]);
      const { service } = getService();

      await expect(
        service.fetchVendorDisclaimers({ country: 'USA' }),
      ).rejects.toThrow(/Malformed response received from disclaimers API/u);
    });

    it('throws when no bearer token is available', async () => {
      const { service } = getService({ bearerToken: '' });
      await expect(
        service.fetchVendorDisclaimers({ country: 'USA' }),
      ).rejects.toThrow(/Unable to obtain an authentication bearer token/u);
    });

    it('throws an HttpError on a non-ok response', async () => {
      nock(MOCK_API_URL)
        .get('/vendors/moonpay/disclaimers')
        .query({ country: 'USA' })
        .reply(500);
      const { service } = getService();

      await expect(
        service.fetchVendorDisclaimers({ country: 'USA' }),
      ).rejects.toThrow(/failed with status '500'/u);
    });
  });

  describe('createMoonpaySession', () => {
    it('creates a session and returns the token', async () => {
      nock(MOCK_API_URL)
        .post('/vendors/moonpay/sessions')
        .reply(200, { sessionToken: 'session-1' });
      const { service } = getService();

      expect(
        await service.createMoonpaySession({
          partnerIdentityToken: 'partner-identity-token',
          termsAcceptedAt: '2026-01-01T00:00:00.000Z',
          disclaimerIds: ['1'],
        }),
      ).toStrictEqual({ sessionToken: 'session-1' });
    });

    it('throws on a malformed response', async () => {
      nock(MOCK_API_URL).post('/vendors/moonpay/sessions').reply(200, {});
      const { service } = getService();

      await expect(
        service.createMoonpaySession({
          partnerIdentityToken: 'partner-identity-token',
          termsAcceptedAt: '2026-01-01T00:00:00.000Z',
          disclaimerIds: ['1'],
        }),
      ).rejects.toThrow(/Malformed response received from sessions API/u);
    });
  });

  describe('fetchIdosEnclaveJwks', () => {
    it('fetches the JWKS from the idOS enclave well-known path', async () => {
      const response = {
        keys: [{ kty: 'OKP', crv: 'Ed25519', x: 'pub', kid: 'k1' }],
      };
      nock(MOCK_IDOS_ENCLAVE_URL)
        .get('/.well-known/jwks.json')
        .reply(200, response);
      const { service } = getService();

      expect(await service.fetchIdosEnclaveJwks()).toStrictEqual(response);
    });

    it('throws when no idOS enclave base URL is configured', async () => {
      // Omit the option entirely so the constructor falls back to ''.
      const { service } = getService({ idosEnclaveBaseUrl: null });

      await expect(service.fetchIdosEnclaveJwks()).rejects.toThrow(
        /idosEnclaveBaseUrl is not configured; cannot fetch JWKS to verify the encryptionDataKey schema/u,
      );
    });

    it('throws on a malformed response', async () => {
      nock(MOCK_IDOS_ENCLAVE_URL)
        .get('/.well-known/jwks.json')
        .reply(200, { keys: [{ kty: 'OKP' }] });
      const { service } = getService();

      await expect(service.fetchIdosEnclaveJwks()).rejects.toThrow(
        /Malformed response received from idOS enclave JWKS API/u,
      );
    });

    it('reuses a successful response for 24 hours', async () => {
      const response = {
        keys: [{ kty: 'OKP', crv: 'Ed25519', x: 'pub', kid: 'k1' }],
      };
      const now = vi.spyOn(Date, 'now');
      try {
        now.mockReturnValue(1_000);
        nock(MOCK_IDOS_ENCLAVE_URL)
          .get('/.well-known/jwks.json')
          .reply(200, response);
        const { service } = getService();

        expect(await service.fetchIdosEnclaveJwks()).toStrictEqual(response);

        now.mockReturnValue(1_000 + 24 * 60 * 60 * 1000 - 1);
        expect(await service.fetchIdosEnclaveJwks()).toStrictEqual(response);

        now.mockReturnValue(1_000 + 24 * 60 * 60 * 1000);
        const refreshed = {
          keys: [{ kty: 'OKP', crv: 'Ed25519', x: 'pub-2', kid: 'k2' }],
        };
        nock(MOCK_IDOS_ENCLAVE_URL)
          .get('/.well-known/jwks.json')
          .reply(200, refreshed);
        expect(await service.fetchIdosEnclaveJwks()).toStrictEqual(refreshed);
      } finally {
        now.mockRestore();
      }
    });

    it('does not cache a failed or malformed response', async () => {
      nock(MOCK_IDOS_ENCLAVE_URL).get('/.well-known/jwks.json').reply(500);
      nock(MOCK_IDOS_ENCLAVE_URL)
        .get('/.well-known/jwks.json')
        .reply(200, { keys: [{ kty: 'OKP' }] });
      const response = {
        keys: [{ kty: 'OKP', crv: 'Ed25519', x: 'pub', kid: 'k1' }],
      };
      nock(MOCK_IDOS_ENCLAVE_URL)
        .get('/.well-known/jwks.json')
        .reply(200, response);
      const { service } = getService();

      await expect(service.fetchIdosEnclaveJwks()).rejects.toThrow(
        /failed with status '500'/u,
      );
      await expect(service.fetchIdosEnclaveJwks()).rejects.toThrow(
        /Malformed response received from idOS enclave JWKS API/u,
      );
      expect(await service.fetchIdosEnclaveJwks()).toStrictEqual(response);
    });

    it('shares one in-flight request across concurrent callers', async () => {
      const response = {
        keys: [{ kty: 'OKP', crv: 'Ed25519', x: 'pub', kid: 'k1' }],
      };
      nock(MOCK_IDOS_ENCLAVE_URL)
        .get('/.well-known/jwks.json')
        .reply(200, response);
      const { service } = getService();

      const [first, second] = await Promise.all([
        service.fetchIdosEnclaveJwks(),
        service.fetchIdosEnclaveJwks(),
      ]);

      expect(first).toStrictEqual(response);
      expect(second).toStrictEqual(response);
    });
  });

  describe('fetchIdosRelayJwks', () => {
    it('fetches the JWKS from the idOS relay well-known path', async () => {
      const response = {
        keys: [{ kty: 'OKP', crv: 'Ed25519', x: 'relay-pub', kid: 'r1' }],
      };
      nock(MOCK_IDOS_RELAY_URL)
        .get('/.well-known/jwks.json')
        .reply(200, response);
      const { service } = getService();

      expect(await service.fetchIdosRelayJwks()).toStrictEqual(response);
    });

    it('throws when no idOS relay base URL is configured', async () => {
      const { service } = getService({ idosRelayBaseUrl: null });

      await expect(service.fetchIdosRelayJwks()).rejects.toThrow(
        /idosRelayBaseUrl is not configured; cannot fetch JWKS to verify the ukycCapabilityToken schema/u,
      );
    });

    it('throws on a malformed response', async () => {
      nock(MOCK_IDOS_RELAY_URL)
        .get('/.well-known/jwks.json')
        .reply(200, { keys: [{ kty: 'OKP' }] });
      const { service } = getService();

      await expect(service.fetchIdosRelayJwks()).rejects.toThrow(
        /Malformed response received from idOS relay JWKS API/u,
      );
    });

    it('reuses a successful response for 24 hours', async () => {
      const response = {
        keys: [{ kty: 'OKP', crv: 'Ed25519', x: 'relay-pub', kid: 'r1' }],
      };
      const now = vi.spyOn(Date, 'now');
      try {
        now.mockReturnValue(5_000);
        nock(MOCK_IDOS_RELAY_URL)
          .get('/.well-known/jwks.json')
          .reply(200, response);
        const { service } = getService();

        expect(await service.fetchIdosRelayJwks()).toStrictEqual(response);
        expect(await service.fetchIdosRelayJwks()).toStrictEqual(response);
      } finally {
        now.mockRestore();
      }
    });
  });

  describe('createUkycSession', () => {
    const encryptionSchema: EncryptionSchema = {
      serverPublicKey: { kty: 'OKP', crv: 'X25519', x: 'spk-x' },
      jwtChain: 'jwt.chain.sig',
    };
    const response = {
      sessionId: 'sid',
      encryptionDataKey: encryptionSchema,
      ukycCapabilityToken: {
        ...encryptionSchema,
        jwtChain: 'capability.jwt.chain',
      },
    };

    it('creates a UKYC session and returns encryption schemas for wrapping', async () => {
      nock(MOCK_API_URL)
        .post('/sessions', {
          vendorId: 'moonpay',
          vendorUserId: 'mockedId',
          sessionClientPublicKey: SESSION_CLIENT_PUBLIC_KEY,
          residenceCountry: RESIDENCE_COUNTRY,
          vendorMetadata: { foo: 'bar' },
        })
        .reply(200, response);
      const { service } = getService();

      expect(
        await service.createUkycSession({
          sessionClientPublicKey: SESSION_CLIENT_PUBLIC_KEY,
          residenceCountry: RESIDENCE_COUNTRY,
          vendorMetadata: { foo: 'bar' },
          aal2Token: AAL2_TOKEN,
        }),
      ).toStrictEqual(response);
    });

    it('sends kycLevel on the session request when it is given, including zero', async () => {
      nock(MOCK_API_URL)
        .post('/sessions', {
          vendorId: 'kalshi',
          vendorUserId: 'mockedId',
          sessionClientPublicKey: SESSION_CLIENT_PUBLIC_KEY,
          residenceCountry: RESIDENCE_COUNTRY,
          vendorMetadata: {},
          kycLevel: 0,
        })
        .reply(200, response);
      const { service } = getService();

      expect(
        await service.createUkycSession({
          sessionClientPublicKey: SESSION_CLIENT_PUBLIC_KEY,
          residenceCountry: RESIDENCE_COUNTRY,
          vendor: 'kalshi',
          aal2Token: AAL2_TOKEN,
          kycLevel: 0,
        }),
      ).toStrictEqual(response);
    });

    it('sends the partner identity token, and no email, for kalshi', async () => {
      nock(MOCK_API_URL)
        .post('/sessions', {
          vendorId: 'kalshi',
          vendorUserId: 'mockedId',
          sessionClientPublicKey: SESSION_CLIENT_PUBLIC_KEY,
          residenceCountry: RESIDENCE_COUNTRY,
          vendorMetadata: {},
          partnerIdentityToken: 'partner-token',
        })
        .reply(200, response);
      const { service } = getService();

      // kyc-api takes the email from the token's verified claim, so the
      // client never says which address the vendor registers.
      expect(
        await service.createUkycSession({
          sessionClientPublicKey: SESSION_CLIENT_PUBLIC_KEY,
          residenceCountry: RESIDENCE_COUNTRY,
          vendor: 'kalshi',
          aal2Token: AAL2_TOKEN,
          partnerIdentityToken: 'partner-token',
        }),
      ).toStrictEqual(response);
    });

    it('leaves the email out when none is given', async () => {
      nock(MOCK_API_URL)
        .post('/sessions', {
          vendorId: 'kalshi',
          vendorUserId: 'mockedId',
          sessionClientPublicKey: SESSION_CLIENT_PUBLIC_KEY,
          residenceCountry: RESIDENCE_COUNTRY,
          vendorMetadata: {},
        })
        .reply(200, response);
      const { service } = getService();

      expect(
        await service.createUkycSession({
          sessionClientPublicKey: SESSION_CLIENT_PUBLIC_KEY,
          residenceCountry: RESIDENCE_COUNTRY,
          vendor: 'kalshi',
          aal2Token: AAL2_TOKEN,
        }),
      ).toStrictEqual(response);
    });

    it('sends the partner identity token when provided', async () => {
      nock(MOCK_API_URL)
        .post(
          '/sessions',
          (body: Record<string, unknown>) =>
            body.partnerIdentityToken === 'partner-identity-token',
        )
        .reply(200, response);
      const { service } = getService();

      expect(
        await service.createUkycSession({
          sessionClientPublicKey: SESSION_CLIENT_PUBLIC_KEY,
          residenceCountry: RESIDENCE_COUNTRY,
          aal2Token: AAL2_TOKEN,
          partnerIdentityToken: 'partner-identity-token',
        }),
      ).toStrictEqual(response);
    });

    it('forwards the phone-signed Kalshi calls and no email', async () => {
      const signedRequests = [
        {
          path: '/trade-api/v2/isv/enrollment/intents',
          headers: { Signature: 'signed-intent' },
          body: '',
        },
        {
          path: '/trade-api/v2/isv/users/link',
          headers: { Signature: 'signed-link' },
          body: '{"email":"a@b.co"}',
        },
      ];
      nock(MOCK_API_URL)
        .post('/sessions', {
          vendorId: 'kalshi',
          vendorUserId: 'mockedId',
          sessionClientPublicKey: SESSION_CLIENT_PUBLIC_KEY,
          residenceCountry: RESIDENCE_COUNTRY,
          vendorMetadata: {},
          signedRequests,
        })
        .reply(200, response);
      const { service } = getService();

      expect(
        await service.createUkycSession({
          sessionClientPublicKey: SESSION_CLIENT_PUBLIC_KEY,
          residenceCountry: RESIDENCE_COUNTRY,
          vendor: 'kalshi',
          aal2Token: AAL2_TOKEN,
          signedRequests,
        }),
      ).toStrictEqual(response);
    });

    it('omits the partner identity token when not provided', async () => {
      nock(MOCK_API_URL)
        .post(
          '/sessions',
          (body: Record<string, unknown>) => !('partnerIdentityToken' in body),
        )
        .reply(200, response);
      const { service } = getService();

      expect(
        await service.createUkycSession({
          sessionClientPublicKey: SESSION_CLIENT_PUBLIC_KEY,
          residenceCountry: RESIDENCE_COUNTRY,
          aal2Token: AAL2_TOKEN,
        }),
      ).toStrictEqual(response);
    });

    it('authenticates session creation with the aal2 token', async () => {
      nock(MOCK_API_URL)
        .post(
          '/sessions',
          (body: Record<string, unknown>) => body.aal2Token === undefined,
        )
        .matchHeader('authorization', `Bearer ${AAL2_TOKEN}`)
        .reply(200, response);
      const { service } = getService({ bearerToken: 'wallet-bearer' });

      expect(
        await service.createUkycSession({
          sessionClientPublicKey: SESSION_CLIENT_PUBLIC_KEY,
          residenceCountry: RESIDENCE_COUNTRY,
          aal2Token: AAL2_TOKEN,
        }),
      ).toStrictEqual(response);
    });

    it('throws when aal2Token is missing', async () => {
      const { service } = getService();

      await expect(
        service.createUkycSession({
          sessionClientPublicKey: SESSION_CLIENT_PUBLIC_KEY,
          residenceCountry: RESIDENCE_COUNTRY,
          aal2Token: '',
        }),
      ).rejects.toThrow(/aal2Token is required/u);
    });

    it('throws on a malformed response', async () => {
      nock(MOCK_API_URL).post('/sessions').reply(200, { unexpected: true });
      const { service } = getService();

      await expect(
        service.createUkycSession({
          sessionClientPublicKey: SESSION_CLIENT_PUBLIC_KEY,
          residenceCountry: RESIDENCE_COUNTRY,
          vendorMetadata: {},
          aal2Token: AAL2_TOKEN,
        }),
      ).rejects.toThrow(/Malformed response received from UKYC sessions API/u);
    });
  });

  describe('resetWrappingKeys', () => {
    const encryptionSchema: EncryptionSchema = {
      serverPublicKey: { kty: 'OKP', crv: 'X25519', x: 'spk-x' },
      jwtChain: 'jwt.chain.sig',
    };
    const response = {
      sessionId: 'sid',
      encryptionDataKey: encryptionSchema,
      ukycCapabilityToken: {
        ...encryptionSchema,
        jwtChain: 'capability.jwt.chain',
      },
    };

    it('posts wrapping-keys and returns encryption schemas', async () => {
      nock(MOCK_API_URL)
        .post(
          '/sessions/sid/wrapping-keys',
          (body: Record<string, unknown>) =>
            body.sessionClientPublicKey === SESSION_CLIENT_PUBLIC_KEY,
        )
        .reply(200, response);
      const { service } = getService();

      expect(
        await service.resetWrappingKeys({
          sessionId: 'sid',
          sessionClientPublicKey: SESSION_CLIENT_PUBLIC_KEY,
        }),
      ).toStrictEqual(response);
    });

    it('url-encodes the session id', async () => {
      nock(MOCK_API_URL)
        .post('/sessions/a%2Fb/wrapping-keys')
        .reply(200, { ...response, sessionId: 'a/b' });
      const { service } = getService();

      expect(
        await service.resetWrappingKeys({
          sessionId: 'a/b',
          sessionClientPublicKey: SESSION_CLIENT_PUBLIC_KEY,
        }),
      ).toStrictEqual({ ...response, sessionId: 'a/b' });
    });

    it('throws on a malformed response', async () => {
      nock(MOCK_API_URL)
        .post('/sessions/sid/wrapping-keys')
        .reply(200, { unexpected: true });
      const { service } = getService();

      await expect(
        service.resetWrappingKeys({
          sessionId: 'sid',
          sessionClientPublicKey: SESSION_CLIENT_PUBLIC_KEY,
        }),
      ).rejects.toThrow(/Malformed response received from wrapping keys API/u);
    });
  });

  describe('setAuthorizations', () => {
    const wrappedEncryptionDataKey = { nonce: 'nonce-1', data: 'data-1' };
    const wrappedUkycCapabilityToken = { nonce: 'nonce-2', data: 'data-2' };
    const statusResponse = {
      id: 'sid',
      finalStatus: 'approved',
      statusMessage: 'All good',
      externalUserId: 'ext-1',
      kycStatus: 'approved',
      vendor: 'sumsub',
      vendorStatus: 'GREEN',
      currentStep: 'approved',
    };

    it('posts the wrapped secrets and returns the session status', async () => {
      nock(MOCK_API_URL)
        .post('/sessions/sid/authorizations', {
          wrappedEncryptionDataKey,
          wrappedUkycCapabilityToken,
        })
        .reply(200, statusResponse);
      const { service } = getService();

      expect(
        await service.setAuthorizations({
          sessionId: 'sid',
          wrappedEncryptionDataKey,
          wrappedUkycCapabilityToken,
        }),
      ).toStrictEqual(statusResponse);
    });

    it('url-encodes the session id', async () => {
      nock(MOCK_API_URL)
        .post('/sessions/a%2Fb/authorizations')
        .reply(200, statusResponse);
      const { service } = getService();

      expect(
        await service.setAuthorizations({
          sessionId: 'a/b',
          wrappedEncryptionDataKey,
          wrappedUkycCapabilityToken,
        }),
      ).toStrictEqual(statusResponse);
    });

    it('throws on a malformed response', async () => {
      nock(MOCK_API_URL)
        .post('/sessions/sid/authorizations')
        .reply(200, { unexpected: true });
      const { service } = getService();

      await expect(
        service.setAuthorizations({
          sessionId: 'sid',
          wrappedEncryptionDataKey,
          wrappedUkycCapabilityToken,
        }),
      ).rejects.toThrow(/Malformed response received from authorizations API/u);
    });
  });

  describe('createDeletion', () => {
    const encryptionSchema: EncryptionSchema = {
      serverPublicKey: { kty: 'OKP', crv: 'X25519', x: 'spk-x' },
      jwtChain: 'capability.jwt.chain',
    };
    const response = {
      deletionId: 'deletion-1',
      ukycCapabilityToken: encryptionSchema,
    };

    it('posts the client public key and returns the deletion wrapping key', async () => {
      nock(MOCK_API_URL, {
        reqheaders: { authorization: `Bearer ${AAL2_TOKEN}` },
      })
        .post(
          '/deletions',
          (body: Record<string, unknown>) =>
            body.sessionClientPublicKey === SESSION_CLIENT_PUBLIC_KEY,
        )
        .reply(201, response);
      const { service } = getService();

      expect(
        await service.createDeletion({
          sessionClientPublicKey: SESSION_CLIENT_PUBLIC_KEY,
          aal2Token: AAL2_TOKEN,
        }),
      ).toStrictEqual(response);
    });

    it('throws when aal2Token is missing', async () => {
      const { service } = getService();

      await expect(
        service.createDeletion({
          sessionClientPublicKey: SESSION_CLIENT_PUBLIC_KEY,
          aal2Token: '',
        }),
      ).rejects.toThrow(/aal2Token is required/u);
    });

    it('throws on a malformed response', async () => {
      nock(MOCK_API_URL).post('/deletions').reply(201, { unexpected: true });
      const { service } = getService();

      await expect(
        service.createDeletion({
          sessionClientPublicKey: SESSION_CLIENT_PUBLIC_KEY,
          aal2Token: AAL2_TOKEN,
        }),
      ).rejects.toThrow(/Malformed response received from deletions API/u);
    });
  });

  describe('completeDeletion', () => {
    const wrappedUkycCapabilityToken = { nonce: 'nonce-1', data: 'data-1' };

    it('deletes with the wrapped token and accepts an empty response', async () => {
      nock(MOCK_API_URL, {
        reqheaders: { authorization: `Bearer ${AAL2_TOKEN}` },
      })
        .delete(
          '/deletions/deletion-1',
          (body: Record<string, unknown>) =>
            JSON.stringify(body.wrappedUkycCapabilityToken) ===
            JSON.stringify(wrappedUkycCapabilityToken),
        )
        .reply(204);
      const { service } = getService();

      expect(
        await service.completeDeletion({
          deletionId: 'deletion-1',
          wrappedUkycCapabilityToken,
          aal2Token: AAL2_TOKEN,
        }),
      ).toBeUndefined();
    });

    it('throws when aal2Token is missing', async () => {
      const { service } = getService();

      await expect(
        service.completeDeletion({
          deletionId: 'deletion-1',
          wrappedUkycCapabilityToken,
          aal2Token: '',
        }),
      ).rejects.toThrow(/aal2Token is required/u);
    });

    it('url-encodes the deletion id', async () => {
      nock(MOCK_API_URL).delete('/deletions/a%2Fb').reply(204);
      const { service } = getService();

      expect(
        await service.completeDeletion({
          deletionId: 'a/b',
          wrappedUkycCapabilityToken,
          aal2Token: AAL2_TOKEN,
        }),
      ).toBeUndefined();
    });
  });

  describe('createJourney', () => {
    it('fetches the applicant access token for a session', async () => {
      const response = { status: 'ok', applicantAccessToken: 'aat' };
      nock(MOCK_API_URL).post('/sessions/sid/journey').reply(200, response);
      const { service } = getService();

      expect(await service.createJourney('sid')).toStrictEqual(response);
    });

    it('does not send a Content-Type header since it has no body', async () => {
      const response = { status: 'ok', applicantAccessToken: 'aat' };
      nock(MOCK_API_URL, { badheaders: ['content-type'] })
        .post('/sessions/sid/journey')
        .reply(200, response);
      const { service } = getService();

      expect(await service.createJourney('sid')).toStrictEqual(response);
    });

    it('throws on a malformed response', async () => {
      nock(MOCK_API_URL)
        .post('/sessions/sid/journey')
        .reply(200, { status: 'ok' });
      const { service } = getService();

      await expect(service.createJourney('sid')).rejects.toThrow(
        /Malformed response received from journey API/u,
      );
    });
  });

  describe('getSessionStatus', () => {
    it('returns the session status', async () => {
      const response = {
        id: 'sid',
        finalStatus: 'approved',
        statusMessage: 'All good',
        externalUserId: 'ext-1',
        kycStatus: 'approved',
        vendor: 'sumsub',
        vendorStatus: 'GREEN',
        consentStatus: 'given',
        idOSStatus: 'active',
        capabilityAuthorizationStatus: 'stored',
        currentStep: 'approved',
      };
      nock(MOCK_API_URL).get('/sessions/sid/status').reply(200, response);
      const { service } = getService();

      expect(
        await service.getSessionStatus({ sessionId: 'sid' }),
      ).toStrictEqual(response);
    });

    it('url-encodes the session id', async () => {
      const response = {
        id: 'a/b',
        finalStatus: 'pending',
        externalUserId: 'ext-1',
        kycStatus: 'pending',
        vendor: 'sumsub',
        vendorStatus: 'YELLOW',
        currentStep: 'processing',
      };
      nock(MOCK_API_URL).get('/sessions/a%2Fb/status').reply(200, response);
      const { service } = getService();

      expect(
        await service.getSessionStatus({ sessionId: 'a/b' }),
      ).toStrictEqual(response);
    });

    it('reports finalStatus as new when the session is pending at the kyc step', async () => {
      const response = {
        id: 'sid',
        finalStatus: 'pending',
        externalUserId: 'ext-1',
        kycStatus: 'pending',
        vendor: 'sumsub',
        vendorStatus: 'YELLOW',
        currentStep: 'kyc',
      };
      nock(MOCK_API_URL).get('/sessions/sid/status').reply(200, response);
      const { service } = getService();

      expect(
        await service.getSessionStatus({ sessionId: 'sid' }),
      ).toStrictEqual({
        ...response,
        finalStatus: 'new',
      });
    });

    it('keeps a pending finalStatus when currentStep is not kyc', async () => {
      const response = {
        id: 'sid',
        finalStatus: 'pending',
        externalUserId: 'ext-1',
        kycStatus: 'pending',
        vendor: 'iron',
        vendorStatus: 'pending',
        currentStep: 'phoneOtpCollection',
      };
      nock(MOCK_API_URL).get('/sessions/sid/status').reply(200, response);
      const { service } = getService();

      expect(
        await service.getSessionStatus({ sessionId: 'sid' }),
      ).toStrictEqual(response);
    });

    it('keeps finalStatus and an unrecognized currentStep', async () => {
      const response = {
        id: 'sid',
        finalStatus: 'pending',
        externalUserId: 'ext-1',
        kycStatus: 'pending',
        vendor: 'iron',
        vendorStatus: 'pending',
        currentStep: 'addressCollection',
      };
      nock(MOCK_API_URL).get('/sessions/sid/status').reply(200, response);
      const { service } = getService();

      expect(
        await service.getSessionStatus({ sessionId: 'sid' }),
      ).toStrictEqual(response);
    });

    it('returns the session when currentStep is omitted', async () => {
      const response = {
        id: 'sid',
        finalStatus: 'pending',
        externalUserId: 'ext-1',
        kycStatus: 'pending',
        vendor: 'iron',
        vendorStatus: 'pending',
      };
      nock(MOCK_API_URL).get('/sessions/sid/status').reply(200, response);
      const { service } = getService();

      expect(
        await service.getSessionStatus({ sessionId: 'sid' }),
      ).toStrictEqual(response);
    });

    it('throws on a malformed response', async () => {
      nock(MOCK_API_URL)
        .get('/sessions/sid/status')
        .reply(200, { finalStatus: 'approved' });
      const { service } = getService();

      await expect(
        service.getSessionStatus({ sessionId: 'sid' }),
      ).rejects.toThrow(/Malformed response received from session status API/u);
    });

    it('throws an HttpError on a non-ok response', async () => {
      nock(MOCK_API_URL).get('/sessions/sid/status').reply(404);
      const { service } = getService();

      await expect(
        service.getSessionStatus({ sessionId: 'sid' }),
      ).rejects.toThrow(/failed with status '404'/u);
    });

    it('includes the API error message in HttpError when present', async () => {
      nock(MOCK_API_URL)
        .get('/sessions/sid/status')
        .reply(409, { message: 'session_not_in_valid_state' });
      const { service } = getService();

      await expect(
        service.getSessionStatus({ sessionId: 'sid' }),
      ).rejects.toThrow(/session_not_in_valid_state/u);
    });

    it('includes the API error field in HttpError when message is absent', async () => {
      nock(MOCK_API_URL)
        .get('/sessions/sid/status')
        .reply(409, { error: 'session_not_in_valid_state' });
      const { service } = getService();

      await expect(
        service.getSessionStatus({ sessionId: 'sid' }),
      ).rejects.toThrow(/session_not_in_valid_state/u);
    });

    it('keeps the error code kyc-api sends on a KycApiError', async () => {
      nock(MOCK_API_URL).get('/sessions/sid/status').reply(400, {
        code: 'kalshi_signed_request_rejected',
        message: 'Kalshi refused the signature',
      });
      const { service } = getService();

      await expect(
        service.getSessionStatus({ sessionId: 'sid' }),
      ).rejects.toMatchObject({
        name: 'KycApiError',
        httpStatus: 400,
        code: 'kalshi_signed_request_rejected',
        message: expect.stringContaining(
          'Kalshi refused the signature: kalshi_signed_request_rejected',
        ),
      });
    });

    it('takes the error code from the error field beside a message', async () => {
      nock(MOCK_API_URL).get('/sessions/sid/status').reply(400, {
        error: 'otp_incorrect',
        message: 'That code is wrong',
      });
      const { service } = getService();

      await expect(
        service.getSessionStatus({ sessionId: 'sid' }),
      ).rejects.toMatchObject({
        httpStatus: 400,
        code: 'otp_incorrect',
        message: expect.stringContaining('That code is wrong: otp_incorrect'),
      });
    });

    it('has no error code when the body sends none', async () => {
      nock(MOCK_API_URL)
        .get('/sessions/sid/status')
        .reply(500, { message: 'boom' });
      const { service } = getService();

      await expect(
        service.getSessionStatus({ sessionId: 'sid' }),
      ).rejects.toMatchObject({ httpStatus: 500, code: undefined });
    });

    it('prefers a string error field when message is not a string', async () => {
      nock(MOCK_API_URL)
        .get('/sessions/sid/status')
        .reply(409, { message: 123, error: 'session_not_in_valid_state' });
      const { service } = getService();

      await expect(
        service.getSessionStatus({ sessionId: 'sid' }),
      ).rejects.toThrow(/session_not_in_valid_state/u);
    });

    it('falls back to status-only HttpError when the body has no useful fields', async () => {
      nock(MOCK_API_URL)
        .get('/sessions/sid/status')
        .reply(409, { message: 1, error: 2 });
      const { service } = getService();

      await expect(
        service.getSessionStatus({ sessionId: 'sid' }),
      ).rejects.toThrow(/failed with status '409'$/u);
    });

    it('falls back to status-only HttpError when the body is not an object', async () => {
      nock(MOCK_API_URL).get('/sessions/sid/status').reply(409, 'null');
      const { service } = getService();

      await expect(
        service.getSessionStatus({ sessionId: 'sid' }),
      ).rejects.toThrow(/failed with status '409'$/u);
    });
  });

  describe('getSessionStatusForVendor', () => {
    const response = {
      id: 'sid',
      finalStatus: 'approved',
      statusMessage: 'All good',
      externalUserId: 'ext-1',
      kycStatus: 'approved',
      vendor: 'iron',
      vendorStatus: 'GREEN',
      currentStep: 'approved',
    };

    it('returns the latest session status for the vendor', async () => {
      nock(MOCK_API_URL)
        .get('/sessions/latest/status/iron')
        .reply(200, response);
      const { service } = getService();

      expect(await service.getSessionStatusForVendor('iron')).toStrictEqual(
        response,
      );
    });

    it('returns null when no latest session exists for the vendor', async () => {
      nock(MOCK_API_URL).get('/sessions/latest/status/moonpay').reply(404);
      const { service } = getService();

      expect(await service.getSessionStatusForVendor('moonpay')).toBeNull();
    });

    it('returns null on a 204 response', async () => {
      nock(MOCK_API_URL).get('/sessions/latest/status/iron').reply(204);
      const { service } = getService();

      expect(await service.getSessionStatusForVendor('iron')).toBeNull();
    });

    it('throws on a malformed response', async () => {
      nock(MOCK_API_URL)
        .get('/sessions/latest/status/iron')
        .reply(200, { finalStatus: 'approved' });
      const { service } = getService();

      await expect(service.getSessionStatusForVendor('iron')).rejects.toThrow(
        /Malformed response received from latest session status API/u,
      );
    });

    it('throws an HttpError on a non-ok response other than 404', async () => {
      nock(MOCK_API_URL).get('/sessions/latest/status/iron').reply(500);
      const { service } = getService();

      await expect(service.getSessionStatusForVendor('iron')).rejects.toThrow(
        /failed with status '500'/u,
      );
    });
  });

  describe('getStep', () => {
    it('returns the step kyc-api decides for the vendor', async () => {
      nock(MOCK_API_URL)
        .get('/vendors/kalshi/step')
        .matchHeader('authorization', 'Bearer test-bearer')
        .reply(200, {
          vendor: 'kalshi',
          step: { id: 'mfa' },
          status: 'none',
          sessionId: null,
        });
      const { service } = getService();

      expect(await service.getStep('kalshi')).toStrictEqual({
        step: { id: 'mfa' },
        status: 'none',
        sessionId: null,
        reasons: [],
      });
    });

    it('sends the accepted terms as a query parameter', async () => {
      nock(MOCK_API_URL)
        .get('/vendors/kalshi/step')
        .query({
          acceptedDisclaimerIds: 'tos-v1,privacy-v1',
        })
        .reply(200, {
          vendor: 'kalshi',
          step: { id: 'mfa' },
          status: 'none',
        });
      const { service } = getService();

      expect(
        await service.getStep('kalshi', {
          acceptedDisclaimerIds: ['tos-v1', 'privacy-v1'],
        }),
      ).toStrictEqual({
        step: { id: 'mfa' },
        status: 'none',
        sessionId: null,
        reasons: [],
      });
    });

    it("returns the vendor's relay session id", async () => {
      nock(MOCK_API_URL)
        .get('/vendors/kalshi/step')
        .reply(200, {
          vendor: 'kalshi',
          step: { id: 'sumsub' },
          status: 'none',
          sessionId: 'relay-session-1',
        });
      const { service } = getService();

      expect(await service.getStep('kalshi')).toStrictEqual({
        step: { id: 'sumsub' },
        status: 'none',
        sessionId: 'relay-session-1',
        reasons: [],
      });
    });

    it('returns the retry reasons kyc-api sends', async () => {
      nock(MOCK_API_URL)
        .get('/vendors/kalshi/step')
        .reply(200, {
          vendor: 'kalshi',
          step: { id: 'sumsub' },
          status: 'retry',
          sessionId: 'relay-session-1',
          reasons: ['invalid_address', 'poa_required'],
        });
      const { service } = getService();

      expect(await service.getStep('kalshi')).toStrictEqual({
        step: { id: 'sumsub' },
        status: 'retry',
        sessionId: 'relay-session-1',
        reasons: ['invalid_address', 'poa_required'],
      });
    });

    it.each(['none', 'pending', 'approved', 'rejected', 'unrecognised'])(
      'returns the reasons kyc-api sends for the %s status',
      async (status) => {
        nock(MOCK_API_URL)
          .get('/vendors/kalshi/step')
          .reply(200, {
            vendor: 'kalshi',
            step: { id: 'sumsub' },
            status,
            sessionId: 'relay-session-1',
            reasons: ['invalid_address'],
          });
        const { service } = getService();

        expect((await service.getStep('kalshi')).reasons)
          .toMatchInlineSnapshot(`
          [
            "invalid_address",
          ]
        `);
      },
    );

    it('returns no reasons for a retry answer that omits them', async () => {
      nock(MOCK_API_URL)
        .get('/vendors/kalshi/step')
        .reply(200, {
          vendor: 'kalshi',
          step: { id: 'sumsub' },
          status: 'retry',
          sessionId: 'relay-session-1',
        });
      const { service } = getService();

      expect(await service.getStep('kalshi')).toMatchInlineSnapshot(`
        {
          "reasons": [],
          "sessionId": "relay-session-1",
          "status": "retry",
          "step": {
            "id": "sumsub",
          },
        }
      `);
    });

    it('returns where the vendor MFA code went in the kalshi_mfa_challenge metadata', async () => {
      nock(MOCK_API_URL)
        .get('/vendors/kalshi/step')
        .reply(200, {
          vendor: 'kalshi',
          step: {
            id: 'kalshi_mfa_challenge',
            metadata: { method: 'sms', hint: '0126' },
          },
          status: 'none',
          sessionId: 'relay-session-1',
          reasons: [],
        });
      const { service } = getService();

      expect(await service.getStep('kalshi')).toMatchInlineSnapshot(`
        {
          "reasons": [],
          "sessionId": "relay-session-1",
          "status": "none",
          "step": {
            "id": "kalshi_mfa_challenge",
            "metadata": {
              "hint": "0126",
              "method": "sms",
            },
          },
        }
      `);
    });

    it.each([
      [
        'a vendor MFA method this version does not know',
        { method: 'passkey' },
        { id: 'kalshi_mfa_challenge', metadata: { method: 'passkey' } },
      ],
      [
        'no metadata before the first send',
        undefined,
        { id: 'kalshi_mfa_challenge' },
      ],
    ])(
      'returns kalshi_mfa_challenge with %s',
      async (_, metadata, expected) => {
        nock(MOCK_API_URL)
          .get('/vendors/kalshi/step')
          .reply(200, {
            vendor: 'kalshi',
            step: { id: 'kalshi_mfa_challenge', metadata },
            status: 'none',
            sessionId: 'relay-session-1',
          });
        const { service } = getService();

        expect((await service.getStep('kalshi')).step).toStrictEqual(expected);
      },
    );

    it('turns kalshi_mfa_challenge metadata without a method into error', async () => {
      nock(MOCK_API_URL)
        .get('/vendors/kalshi/step')
        .reply(200, {
          vendor: 'kalshi',
          step: { id: 'kalshi_mfa_challenge', metadata: { hint: '0126' } },
          status: 'none',
        });
      const { service } = getService();

      expect((await service.getStep('kalshi')).step).toStrictEqual({
        id: 'error',
      });
    });

    it('returns a null session id when kyc-api omits it', async () => {
      nock(MOCK_API_URL)
        .get('/vendors/kalshi/step')
        .reply(200, {
          vendor: 'kalshi',
          step: { id: 'terms' },
          status: 'none',
        });
      const { service } = getService();

      expect((await service.getStep('kalshi')).sessionId).toBeNull();
    });

    it('sends the country the accepted terms were loaded for', async () => {
      const queries: unknown[] = [];
      nock(MOCK_API_URL)
        .get('/vendors/kalshi/step')
        .query((query) => {
          queries.push(query);
          return true;
        })
        .reply(200, { vendor: 'kalshi', step: { id: 'mfa' }, status: 'none' });
      const { service } = getService();

      await service.getStep('kalshi', {
        vendorTermsAcceptedLocally: true,
        acceptedDisclaimerIds: ['kalshi_privacy_policy'],
        country: 'USA',
        sumsubSubmittedAt: '2026-12-15T21:20:00.000Z',
      });

      expect(queries).toMatchInlineSnapshot(`
        [
          {
            "acceptedDisclaimerIds": "kalshi_privacy_policy",
            "country": "USA",
            "sumsubSubmittedAt": "2026-12-15T21:20:00.000Z",
            "vendorTermsAcceptedLocally": "true",
          },
        ]
      `);
    });

    it('sends an empty acceptedDisclaimerIds value for an empty list and omits it when undefined', async () => {
      const queries: unknown[] = [];
      nock(MOCK_API_URL)
        .get('/vendors/kalshi/step')
        .query((query) => {
          queries.push(query);
          return true;
        })
        .times(2)
        .reply(200, { vendor: 'kalshi', step: { id: 'mfa' }, status: 'none' });
      const { service } = getService();

      await service.getStep('kalshi', {
        acceptedDisclaimerIds: [],
        country: 'USA',
      });
      await service.getStep('kalshi', { country: 'USA' });

      expect(queries).toMatchInlineSnapshot(`
        [
          {
            "acceptedDisclaimerIds": "",
            "country": "USA",
          },
          {
            "country": "USA",
          },
        ]
      `);
    });

    it('sends the MFA and Iron terms flags as query parameters', async () => {
      nock(MOCK_API_URL)
        .get('/vendors/kalshi/step')
        .query({ mfaCompleted: 'true' })
        .reply(200, {
          vendor: 'kalshi',
          step: { id: 'terms' },
          status: 'none',
        });
      nock(MOCK_API_URL)
        .get('/vendors/iron/step')
        .query({ vendorTermsAcceptedLocally: 'true' })
        .reply(200, {
          vendor: 'iron',
          step: { id: 'mfa' },
          status: 'none',
        });
      const { service } = getService();

      expect(
        await service.getStep('kalshi', { mfaCompleted: true }),
      ).toStrictEqual({
        step: { id: 'terms' },
        status: 'none',
        sessionId: null,
        reasons: [],
      });
      expect(
        await service.getStep('iron', { vendorTermsAcceptedLocally: true }),
      ).toStrictEqual({
        step: { id: 'mfa' },
        status: 'none',
        sessionId: null,
        reasons: [],
      });
    });

    it('ignores a field kyc-api adds that this version does not know', async () => {
      nock(MOCK_API_URL)
        .get('/vendors/kalshi/step')
        .reply(200, {
          vendor: 'kalshi',
          step: { id: 'kalshi_email_link' },
          status: 'pending',
          somethingNew: true,
        });
      const { service } = getService();

      expect(await service.getStep('kalshi')).toStrictEqual({
        step: { id: 'kalshi_email_link' },
        status: 'pending',
        sessionId: null,
        reasons: [],
      });
    });

    it('turns a step this version does not know into error', async () => {
      nock(MOCK_API_URL)
        .get('/vendors/iron/step')
        .reply(200, {
          vendor: 'iron',
          step: { id: 'brand_new_step' },
          status: 'none',
        });
      const { service } = getService();

      expect((await service.getStep('iron')).step).toStrictEqual({
        id: 'error',
      });
    });

    it('ignores the metadata kyc-api sends for a step that takes none', async () => {
      nock(MOCK_API_URL)
        .get('/vendors/kalshi/step')
        .reply(200, {
          vendor: 'kalshi',
          step: { id: 'sumsub', metadata: { someDetail: 'value' } },
          status: 'none',
        });
      const { service } = getService();

      expect((await service.getStep('kalshi')).step).toMatchInlineSnapshot(`
        {
          "id": "sumsub",
        }
      `);
    });

    it('drops the metadata of a step this version does not know', async () => {
      nock(MOCK_API_URL)
        .get('/vendors/kalshi/step')
        .reply(200, {
          vendor: 'kalshi',
          step: { id: 'brand_new_step', metadata: { someDetail: 'value' } },
          status: 'none',
        });
      const { service } = getService();

      expect((await service.getStep('kalshi')).step).toMatchInlineSnapshot(`
        {
          "id": "error",
        }
      `);
    });

    it('throws when the step is a bare string instead of an object', async () => {
      nock(MOCK_API_URL)
        .get('/vendors/kalshi/step')
        .reply(200, { vendor: 'kalshi', step: 'mfa', status: 'none' });
      const { service } = getService();

      await expect(service.getStep('kalshi')).rejects.toThrow(
        /Malformed response received from vendor step API/u,
      );
    });

    it('throws on a malformed response', async () => {
      nock(MOCK_API_URL).get('/vendors/iron/step').reply(200, {});
      const { service } = getService();

      await expect(service.getStep('iron')).rejects.toThrow(
        /Malformed response received from vendor step API/u,
      );
    });
  });

  describe('acceptVendorTerms', () => {
    it('records the terms for the country', async () => {
      const scope = nock(MOCK_API_URL)
        .post('/vendors/kalshi/disclaimers', {
          disclaimerIds: ['tos-v1'],
          country: 'USA',
        })
        .reply(204);
      const { service } = getService();

      await service.acceptVendorTerms({
        vendor: 'kalshi',
        disclaimerIds: ['tos-v1'],
        country: 'USA',
      });

      expect(scope.isDone()).toBe(true);
    });

    it('leaves the country out when none is given', async () => {
      const scope = nock(MOCK_API_URL)
        .post('/vendors/iron/disclaimers', { disclaimerIds: ['tos-v1'] })
        .reply(204);
      const { service } = getService();

      await service.acceptVendorTerms({
        vendor: 'iron',
        disclaimerIds: ['tos-v1'],
      });

      expect(scope.isDone()).toBe(true);
    });

    it('reports nothing about the step, which is read separately', async () => {
      nock(MOCK_API_URL).post('/vendors/iron/disclaimers').reply(204);
      const { service } = getService();

      expect(
        await service.acceptVendorTerms({
          vendor: 'iron',
          disclaimerIds: ['a'],
        }),
      ).toBeUndefined();
    });
  });

  describe('sendEmailOtp', () => {
    const status = {
      id: 'sid-1',
      finalStatus: 'new',
      externalUserId: 'ext-1',
      kycStatus: 'new',
      vendor: 'kalshi',
      vendorStatus: 'new',
      currentStep: 'emailOtpVerification',
    };

    it('sends an empty body when there is no signed request', async () => {
      nock(MOCK_API_URL)
        .post('/sessions/sid-1/onboarding/email/resend-otp', {})
        .reply(200, status);
      const { service } = getService();

      expect(await service.sendEmailOtp({ sessionId: 'sid-1' })).toStrictEqual(
        status,
      );
    });

    it('forwards a signed Kalshi link', async () => {
      const signedRequest = {
        path: '/trade-api/v2/isv/users/link',
        headers: { Signature: 'signed-link' },
        body: '{"email":"ada@example.com"}',
      };
      nock(MOCK_API_URL)
        .post('/sessions/sid-1/onboarding/email/resend-otp', { signedRequest })
        .reply(200, status);
      const { service } = getService();

      expect(
        await service.sendEmailOtp({ sessionId: 'sid-1', signedRequest }),
      ).toStrictEqual(status);
    });
  });

  describe('verifyEmailOtp', () => {
    const status = {
      id: 'sid-1',
      finalStatus: 'new',
      externalUserId: 'ext-1',
      kycStatus: 'new',
      vendor: 'kalshi',
      vendorStatus: 'new',
      currentStep: 'phoneOtpCollection',
    };

    it('posts the code', async () => {
      nock(MOCK_API_URL)
        .post('/sessions/sid-1/onboarding/email/verify-otp', { otp: '123456' })
        .reply(200, status);
      const { service } = getService();

      expect(
        await service.verifyEmailOtp({ sessionId: 'sid-1', otp: '123456' }),
      ).toStrictEqual(status);
    });

    it('forwards a signed Kalshi verify call with no otp', async () => {
      const signedRequest = {
        path: '/trade-api/v2/isv/users/link/verify',
        headers: { Signature: 'signed-verify' },
        body: '{"code":"123456"}',
      };
      nock(MOCK_API_URL)
        .post('/sessions/sid-1/onboarding/email/verify-otp', { signedRequest })
        .reply(200, status);
      const { service } = getService();

      expect(
        await service.verifyEmailOtp({ sessionId: 'sid-1', signedRequest }),
      ).toStrictEqual(status);
    });
  });

  describe('an account that has not finished Kalshi KYC', () => {
    const signedRequest = {
      path: '/trade-api/v2/isv/users/link/verify',
      headers: { Signature: 'signed' },
      body: '{"code":"123456"}',
    };

    it.each([
      ['email/verify-otp', 'verifyEmailOtp'],
      ['vendor-mfa/send-otp', 'sendVendorMfaOtp'],
      ['vendor-mfa/verify-otp', 'verifyVendorMfaOtp'],
    ] as const)(
      'surfaces vendor_account_unfinished from %s as a 409 KycApiError',
      async (route, method) => {
        nock(MOCK_API_URL)
          .post(`/sessions/sid-1/onboarding/${route}`)
          .reply(409, {
            code: 'vendor_account_unfinished',
            message: 'vendor_account_unfinished',
          });
        const { service } = getService();

        const error = await service[method]({
          sessionId: 'sid-1',
          signedRequest,
        }).catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(KycApiError);
        expect(error).toMatchObject({
          httpStatus: 409,
          code: 'vendor_account_unfinished',
        });
        expect(getKycKalshiErrorCode(error)).toBe('vendor_account_unfinished');
      },
    );
  });

  describe('sendPhoneOtp', () => {
    it('posts the phone number and returns the status', async () => {
      const status = {
        id: 'sid-1',
        finalStatus: 'new',
        externalUserId: 'ext-1',
        kycStatus: 'new',
        vendor: 'kalshi',
        vendorStatus: 'new',
        currentStep: 'phoneOtpCollection',
      };
      nock(MOCK_API_URL)
        .post('/sessions/sid-1/onboarding/phone/send-otp', {
          phoneNumber: '+18888888888',
        })
        .reply(200, status);
      const { service } = getService();

      expect(
        await service.sendPhoneOtp({
          sessionId: 'sid-1',
          phoneNumber: '+18888888888',
        }),
      ).toStrictEqual(status);
    });
  });

  describe('verifyPhoneOtp', () => {
    it('posts the code and returns the status', async () => {
      const status = {
        id: 'sid-1',
        finalStatus: 'new',
        externalUserId: 'ext-1',
        kycStatus: 'new',
        vendor: 'kalshi',
        vendorStatus: 'new',
        currentStep: 'phoneOtpVerification',
      };
      nock(MOCK_API_URL)
        .post('/sessions/sid-1/onboarding/phone/verify-otp', { otp: '888888' })
        .reply(200, status);
      const { service } = getService();

      expect(
        await service.verifyPhoneOtp({ sessionId: 'sid-1', otp: '888888' }),
      ).toStrictEqual(status);
    });
  });

  describe('sendVendorMfaOtp', () => {
    const signedRequest = {
      path: '/trade-api/v2/isv/users/link/challenge',
      headers: { Signature: 'signed-challenge' },
      body: '',
    };

    it('forwards the signed challenge and returns the status', async () => {
      const status = {
        id: 'sid-1',
        finalStatus: 'new',
        externalUserId: 'ext-1',
        kycStatus: 'new',
        vendor: 'kalshi',
        vendorStatus: 'new',
        currentStep: 'vendorMfaCollection',
      };
      nock(MOCK_API_URL)
        .post('/sessions/sid-1/onboarding/vendor-mfa/send-otp', {
          signedRequest,
        })
        .reply(200, status);
      const { service } = getService();

      expect(
        await service.sendVendorMfaOtp({ sessionId: 'sid-1', signedRequest }),
      ).toMatchInlineSnapshot(`
        {
          "currentStep": "vendorMfaCollection",
          "externalUserId": "ext-1",
          "finalStatus": "new",
          "id": "sid-1",
          "kycStatus": "new",
          "vendor": "kalshi",
          "vendorStatus": "new",
        }
      `);
    });

    it('reads Retry-After seconds from a rate-limited send', async () => {
      nock(MOCK_API_URL)
        .post('/sessions/sid-1/onboarding/vendor-mfa/send-otp')
        .reply(
          429,
          { code: 'vendor_rate_limited', message: 'vendor_rate_limited' },
          { 'Retry-After': '30' },
        );
      const { service } = getService();

      await expect(
        service.sendVendorMfaOtp({ sessionId: 'sid-1', signedRequest }),
      ).rejects.toMatchObject({
        name: 'KycApiError',
        httpStatus: 429,
        code: 'vendor_rate_limited',
        retryAfterSeconds: 30,
      });
    });

    it.each([
      ['no Retry-After header', {}],
      [
        'an HTTP-date Retry-After',
        { 'Retry-After': 'Wed, 21 Oct 2026 07:28:00 GMT' },
      ],
      ['a negative Retry-After', { 'Retry-After': '-5' }],
    ])('has no retryAfterSeconds with %s', async (_name, headers) => {
      nock(MOCK_API_URL)
        .post('/sessions/sid-1/onboarding/vendor-mfa/send-otp')
        .reply(429, { code: 'vendor_rate_limited' }, headers);
      const { service } = getService();

      const error = await service
        .sendVendorMfaOtp({ sessionId: 'sid-1', signedRequest })
        .catch((caught: unknown) => caught);

      expect(error).toMatchObject({ code: 'vendor_rate_limited' });
      expect(error).toHaveProperty('retryAfterSeconds', undefined);
    });
  });

  describe('verifyVendorMfaOtp', () => {
    it('forwards the signed verify call and returns the status', async () => {
      const signedRequest = {
        path: '/trade-api/v2/isv/users/link/verify',
        headers: { Signature: 'signed-verify' },
        body: '{"code":"123456"}',
      };
      const status = {
        id: 'sid-1',
        finalStatus: 'new',
        externalUserId: 'ext-1',
        kycStatus: 'skipped',
        vendor: 'kalshi',
        vendorStatus: 'new',
        currentStep: 'consents',
      };
      nock(MOCK_API_URL)
        .post('/sessions/sid-1/onboarding/vendor-mfa/verify-otp', {
          signedRequest,
        })
        .reply(200, status);
      const { service } = getService();

      expect(
        await service.verifyVendorMfaOtp({ sessionId: 'sid-1', signedRequest }),
      ).toStrictEqual(status);
    });

    it('keeps otp_incorrect on the KycApiError', async () => {
      nock(MOCK_API_URL)
        .post('/sessions/sid-1/onboarding/vendor-mfa/verify-otp')
        .reply(400, { code: 'otp_incorrect', message: 'otp_incorrect' });
      const { service } = getService();

      await expect(
        service.verifyVendorMfaOtp({
          sessionId: 'sid-1',
          signedRequest: {
            path: '/trade-api/v2/isv/users/link/verify',
            headers: {},
            body: '{"code":"000000"}',
          },
        }),
      ).rejects.toMatchObject({ httpStatus: 400, code: 'otp_incorrect' });
    });
  });

  describe('getDataShares', () => {
    const shares = [
      {
        kycSessionId: '11111111-2222-3333-4444-555555555555',
        vendor: 'moonpay',
        sharedAt: '2026-02-02T00:00:00.000Z',
      },
      {
        kycSessionId: '66666666-7777-8888-9999-000000000000',
        vendor: 'iron',
        sharedAt: '2026-01-01T00:00:00.000Z',
      },
    ];

    it('unwraps the shares envelope from the idOS relay', async () => {
      nock(MOCK_IDOS_RELAY_URL)
        .get('/api/kyc/external-user-id/ext-1/shares')
        .matchHeader('authorization', 'Bearer test-bearer')
        .reply(200, { shares });
      const { service } = getService();

      expect(
        await service.getDataShares({ externalUserId: 'ext-1' }),
      ).toStrictEqual(shares);
    });

    it('returns an empty array when no data has been shared', async () => {
      nock(MOCK_IDOS_RELAY_URL)
        .get('/api/kyc/external-user-id/ext-1/shares')
        .reply(200, { shares: [] });
      const { service } = getService();

      expect(
        await service.getDataShares({ externalUserId: 'ext-1' }),
      ).toStrictEqual([]);
    });

    it('keeps shares for vendors this package does not model', async () => {
      const relayShares = [
        {
          kycSessionId: '11111111-2222-3333-4444-555555555555',
          vendor: 'kraken',
          sharedAt: '2026-02-02T00:00:00.000Z',
        },
      ];
      nock(MOCK_IDOS_RELAY_URL)
        .get('/api/kyc/external-user-id/ext-1/shares')
        .reply(200, { shares: relayShares });
      const { service } = getService();

      expect(
        await service.getDataShares({ externalUserId: 'ext-1' }),
      ).toStrictEqual(relayShares);
    });

    it('encodes the external user id in the path', async () => {
      nock(MOCK_IDOS_RELAY_URL)
        .get('/api/kyc/external-user-id/ext%2F1/shares')
        .reply(200, { shares: [] });
      const { service } = getService();

      expect(
        await service.getDataShares({ externalUserId: 'ext/1' }),
      ).toStrictEqual([]);
    });

    it('throws when no idOS relay base URL is configured', async () => {
      const { service } = getService({ idosRelayBaseUrl: null });

      await expect(
        service.getDataShares({ externalUserId: 'ext-1' }),
      ).rejects.toThrow(
        /idosRelayBaseUrl is not configured; cannot fetch data shares/u,
      );
    });

    it('throws on a malformed response', async () => {
      nock(MOCK_IDOS_RELAY_URL)
        .get('/api/kyc/external-user-id/ext-1/shares')
        .reply(200, { shares: [{ kycSessionId: 'sid' }] });
      const { service } = getService();

      await expect(
        service.getDataShares({ externalUserId: 'ext-1' }),
      ).rejects.toThrow(/Malformed response received from data shares API/u);
    });

    it('throws an HttpError on a non-ok response', async () => {
      nock(MOCK_IDOS_RELAY_URL)
        .get('/api/kyc/external-user-id/ext-1/shares')
        .reply(500);
      const { service } = getService();

      await expect(
        service.getDataShares({ externalUserId: 'ext-1' }),
      ).rejects.toThrow(/failed with status '500'/u);
    });
  });

  describe('createVendorCustomer', () => {
    it('creates an Iron customer and returns the validated subset', async () => {
      nock(MOCK_API_URL)
        .post('/vendors/iron/customers', {
          partnerIdentityToken: 'partner-identity-token',
        })
        .reply(200, {
          id: 'iron-1',
          email: 'a@b.co',
          status: 'SigningsRequired',
          customer_type: 'Person',
          name: '',
          partner_id: 'p',
          identification_ids: [],
          signing_ids: [],
          created_at: '2026-01-01T00:00:00.000Z',
          updated_at: '2026-01-01T00:00:00.000Z',
        });
      const { service } = getService();

      expect(
        await service.createVendorCustomer({
          vendor: 'iron',
          partnerIdentityToken: 'partner-identity-token',
        }),
      ).toMatchObject({
        id: 'iron-1',
        email: 'a@b.co',
        status: 'SigningsRequired',
      });
    });

    it('throws on a malformed response', async () => {
      nock(MOCK_API_URL).post('/vendors/iron/customers').reply(200, {});
      const { service } = getService();

      await expect(
        service.createVendorCustomer({
          vendor: 'iron',
          partnerIdentityToken: 'partner-identity-token',
        }),
      ).rejects.toThrow(
        /Malformed response received from vendor customers API/u,
      );
    });

    it('sends one request per call when two calls overlap', async () => {
      const scope = nock(MOCK_API_URL)
        .post('/vendors/iron/customers', {
          partnerIdentityToken: 'partner-identity-token',
        })
        .times(2)
        .reply(200, {
          id: 'iron-1',
          email: 'a@b.co',
          status: 'SigningsRequired',
        });
      const { service } = getService();

      await Promise.all([
        service.createVendorCustomer({
          vendor: 'iron',
          partnerIdentityToken: 'partner-identity-token',
        }),
        service.createVendorCustomer({
          vendor: 'iron',
          partnerIdentityToken: 'partner-identity-token',
        }),
      ]);

      expect(scope.isDone()).toBe(true);
    });
  });

  describe('submitVendorDisclaimers', () => {
    const signings = [
      { id: 'sign-1', customer_id: 'cust-1', content_id: 'disc-1' },
      { id: 'sign-2', customer_id: 'cust-1', content_id: 'disc-2' },
    ];

    it('posts accepted disclaimer ids and returns vendor signings', async () => {
      nock(MOCK_API_URL)
        .post('/vendors/iron/disclaimers', {
          disclaimerIds: ['disc-1', 'disc-2'],
        })
        .reply(200, signings);
      const { service } = getService();

      expect(
        await service.submitVendorDisclaimers({
          vendor: 'iron',
          disclaimerIds: ['disc-1', 'disc-2'],
        }),
      ).toStrictEqual(signings);
    });

    it('accepts extra signing fields and an omitted content_id', async () => {
      nock(MOCK_API_URL)
        .post('/vendors/iron/disclaimers', { disclaimerIds: ['disc-1'] })
        .reply(200, [{ id: 'sign-1', customer_id: 'cust-1', signed: true }]);
      const { service } = getService();

      expect(
        await service.submitVendorDisclaimers({
          vendor: 'iron',
          disclaimerIds: ['disc-1'],
        }),
      ).toMatchObject([{ id: 'sign-1', customer_id: 'cust-1' }]);
    });

    it('throws on a malformed response', async () => {
      nock(MOCK_API_URL).post('/vendors/iron/disclaimers').reply(200, {});
      const { service } = getService();

      await expect(
        service.submitVendorDisclaimers({
          vendor: 'iron',
          disclaimerIds: ['disc-1'],
        }),
      ).rejects.toThrow(
        /Malformed response received from vendor disclaimers API/u,
      );
    });

    it('throws an HttpError on a non-ok response', async () => {
      nock(MOCK_API_URL).post('/vendors/iron/disclaimers').reply(500);
      const { service } = getService();

      await expect(
        service.submitVendorDisclaimers({
          vendor: 'iron',
          disclaimerIds: ['disc-1'],
        }),
      ).rejects.toThrow(/failed with status '500'/u);
    });
  });

  describe('fetchVendorDisclaimers for a non-MoonPay vendor', () => {
    it('returns Iron disclaimers for a country', async () => {
      const disclaimers = [
        { id: '1', display_name: 'Iron Terms', url: 'https://t' },
      ];
      nock(MOCK_API_URL)
        .get('/vendors/iron/disclaimers')
        .query({ country: 'USA' })
        .reply(200, disclaimers);
      const { service } = getService();

      expect(
        await service.fetchVendorDisclaimers({
          vendor: 'iron',
          country: 'USA',
        }),
      ).toStrictEqual(disclaimers);
    });

    it('throws on a malformed response', async () => {
      nock(MOCK_API_URL)
        .get('/vendors/iron/disclaimers')
        .query({ country: 'USA' })
        .reply(200, [{ id: 1 }]);
      const { service } = getService();

      await expect(
        service.fetchVendorDisclaimers({ vendor: 'iron', country: 'USA' }),
      ).rejects.toThrow(/Malformed response received from disclaimers API/u);
    });
  });

  describe('fetchSessionDisclaimersByCountry', () => {
    const documents = {
      idOS: [
        {
          key: 'idos-tos',
          version: '1',
          title: 'idOS ToS',
          url: 'https://idos.example/tos',
        },
      ],
      kycProvider: [
        {
          key: 'sumsub-tos',
          version: '1',
          title: 'SumSub ToS',
          url: 'https://sumsub.example/tos',
        },
      ],
      kycConsumer: [],
    };

    it('returns the global disclaimer catalog for a country', async () => {
      nock(MOCK_API_URL)
        .get('/disclaimers')
        .query({ country: 'USA' })
        .reply(200, documents);
      const { service } = getService();

      expect(
        await service.fetchSessionDisclaimersByCountry({ country: 'USA' }),
      ).toStrictEqual(documents);
    });

    it('keeps kycConsumer documents, including an empty list', async () => {
      nock(MOCK_API_URL)
        .get('/disclaimers')
        .query({ country: 'USA' })
        .reply(200, {
          ...documents,
          kycConsumer: [
            {
              key: 'kalshi_privacy_policy',
              version: 'current',
              url: 'https://kalshi.example/privacy',
            },
            {
              key: 'kalshi_exchange_rulebook',
              version: 'current',
              title: 'Exchange Rulebook',
              url: 'https://kalshi.example/rulebook',
            },
          ],
        });
      nock(MOCK_API_URL)
        .get('/disclaimers')
        .query({ country: 'GBR' })
        .reply(200, documents);
      const { service } = getService();

      const catalogs = {
        withDocuments: (
          await service.fetchSessionDisclaimersByCountry({ country: 'USA' })
        ).kycConsumer,
        empty: (
          await service.fetchSessionDisclaimersByCountry({ country: 'GBR' })
        ).kycConsumer,
      };

      expect(catalogs).toMatchInlineSnapshot(`
        {
          "empty": [],
          "withDocuments": [
            {
              "key": "kalshi_privacy_policy",
              "url": "https://kalshi.example/privacy",
              "version": "current",
            },
            {
              "key": "kalshi_exchange_rulebook",
              "title": "Exchange Rulebook",
              "url": "https://kalshi.example/rulebook",
              "version": "current",
            },
          ],
        }
      `);
    });

    it('throws when the global catalog is missing kycConsumer', async () => {
      const { kycConsumer: _kycConsumer, ...withoutConsumer } = documents;
      nock(MOCK_API_URL)
        .get('/disclaimers')
        .query({ country: 'USA' })
        .reply(200, withoutConsumer);
      const { service } = getService();

      await expect(
        service.fetchSessionDisclaimersByCountry({ country: 'USA' }),
      ).rejects.toThrow(/Malformed response received from disclaimers API/u);
    });

    it('throws when country is not a 3-character code', async () => {
      const { service } = getService();

      await expect(
        service.fetchSessionDisclaimersByCountry({ country: 'US' }),
      ).rejects.toThrow(/ISO 3166-1 alpha-3/u);
    });

    it('throws on a malformed global catalog response', async () => {
      nock(MOCK_API_URL)
        .get('/disclaimers')
        .query({ country: 'USA' })
        .reply(200, {});
      const { service } = getService();

      await expect(
        service.fetchSessionDisclaimersByCountry({ country: 'USA' }),
      ).rejects.toThrow(/Malformed response received from disclaimers API/u);
    });

    it('throws when the global catalog is missing kycProvider', async () => {
      nock(MOCK_API_URL)
        .get('/disclaimers')
        .query({ country: 'USA' })
        .reply(200, { idOS: [] });
      const { service } = getService();

      await expect(
        service.fetchSessionDisclaimersByCountry({ country: 'USA' }),
      ).rejects.toThrow(/Malformed response received from disclaimers API/u);
    });

    it('throws an HttpError on a non-ok global catalog response', async () => {
      nock(MOCK_API_URL)
        .get('/disclaimers')
        .query({ country: 'USA' })
        .reply(500);
      const { service } = getService();

      await expect(
        service.fetchSessionDisclaimersByCountry({ country: 'USA' }),
      ).rejects.toThrow(/failed with status '500'/u);
    });
  });

  describe('fetchSessionDisclaimersBySessionId', () => {
    const documents = {
      idOS: [
        {
          key: 'idos-tos',
          version: '1',
          title: 'idOS ToS',
          url: 'https://idos.example/tos',
          consented: false,
        },
      ],
      kycProvider: [
        {
          key: 'sumsub-tos',
          version: '1',
          title: 'SumSub ToS',
          url: 'https://sumsub.example/tos',
          consented: false,
        },
      ],
      kycConsumer: [],
    };
    const catalog = {
      ...documents,
      credentialReusabilityConsentGiven: false,
    };

    it('returns the session-scoped disclaimer catalog', async () => {
      nock(MOCK_API_URL).get('/sessions/sid-1/disclaimers').reply(200, catalog);
      const { service } = getService();

      expect(
        await service.fetchSessionDisclaimersBySessionId({
          sessionId: 'sid-1',
        }),
      ).toStrictEqual(catalog);
    });

    it('keeps kycConsumer documents with their consent state', async () => {
      nock(MOCK_API_URL)
        .get('/sessions/sid-1/disclaimers')
        .reply(200, {
          ...catalog,
          kycConsumer: [
            {
              key: 'kalshi_klear_rulebook',
              version: 'current',
              title: 'Klear Rulebook',
              url: 'https://kalshi.example/klear',
              consented: false,
            },
          ],
        });
      const { service } = getService();

      const { kycConsumer } = await service.fetchSessionDisclaimersBySessionId({
        sessionId: 'sid-1',
      });

      expect(kycConsumer).toMatchInlineSnapshot(`
        [
          {
            "consented": false,
            "key": "kalshi_klear_rulebook",
            "title": "Klear Rulebook",
            "url": "https://kalshi.example/klear",
            "version": "current",
          },
        ]
      `);
    });

    it('throws on a malformed response', async () => {
      nock(MOCK_API_URL).get('/sessions/sid-1/disclaimers').reply(200, {});
      const { service } = getService();

      await expect(
        service.fetchSessionDisclaimersBySessionId({ sessionId: 'sid-1' }),
      ).rejects.toThrow(
        /Malformed response received from session disclaimers API/u,
      );
    });

    it('throws when the session catalog is missing kycConsumer', async () => {
      const { kycConsumer: _kycConsumer, ...withoutConsumer } = catalog;
      nock(MOCK_API_URL)
        .get('/sessions/sid-1/disclaimers')
        .reply(200, withoutConsumer);
      const { service } = getService();

      await expect(
        service.fetchSessionDisclaimersBySessionId({ sessionId: 'sid-1' }),
      ).rejects.toThrow(
        /Malformed response received from session disclaimers API/u,
      );
    });

    it('throws when the session catalog omits credentialReusabilityConsentGiven', async () => {
      nock(MOCK_API_URL)
        .get('/sessions/sid-1/disclaimers')
        .reply(200, documents);
      const { service } = getService();

      await expect(
        service.fetchSessionDisclaimersBySessionId({ sessionId: 'sid-1' }),
      ).rejects.toThrow(
        /Malformed response received from session disclaimers API/u,
      );
    });

    it('throws when a session document omits consented', async () => {
      nock(MOCK_API_URL)
        .get('/sessions/sid-1/disclaimers')
        .reply(200, {
          idOS: [
            {
              key: 'idos-tos',
              version: '1',
              title: 'idOS ToS',
              url: 'https://idos.example/tos',
            },
          ],
          kycProvider: [],
          credentialReusabilityConsentGiven: false,
        });
      const { service } = getService();

      await expect(
        service.fetchSessionDisclaimersBySessionId({ sessionId: 'sid-1' }),
      ).rejects.toThrow(
        /Malformed response received from session disclaimers API/u,
      );
    });

    it('throws an HttpError on a non-ok response', async () => {
      nock(MOCK_API_URL).get('/sessions/sid-1/disclaimers').reply(500);
      const { service } = getService();

      await expect(
        service.fetchSessionDisclaimersBySessionId({ sessionId: 'sid-1' }),
      ).rejects.toThrow(/failed with status '500'/u);
    });
  });

  describe('submitSessionDisclaimers', () => {
    const recorded = {
      idOS: [
        {
          key: 'idos-tos',
          version: '1',
          title: 'idOS ToS',
          url: 'https://idos.example/tos',
          consented: true,
        },
      ],
      kycProvider: [
        {
          key: 'sumsub-tos',
          version: '1',
          title: 'SumSub ToS',
          url: 'https://sumsub.example/tos',
          consented: true,
        },
      ],
      kycConsumer: [],
      credentialReusabilityConsentGiven: true,
    };

    it('posts consent records and returns the updated catalog', async () => {
      nock(MOCK_API_URL)
        .post('/sessions/sid-1/disclaimers', {
          idOS: [{ key: 'idos-tos', version: '1' }],
          kycProvider: [{ key: 'sumsub-tos', version: '1' }],
          credentialReusabilityConsentGiven: true,
        })
        .reply(200, recorded);
      const { service } = getService();

      expect(
        await service.submitSessionDisclaimers({
          sessionId: 'sid-1',
          idOS: [{ key: 'idos-tos', version: '1' }],
          kycProvider: [{ key: 'sumsub-tos', version: '1' }],
          credentialReusabilityConsentGiven: true,
        }),
      ).toStrictEqual(recorded);
    });

    it('posts kycConsumer records, including an empty list', async () => {
      const bodies: unknown[] = [];
      nock(MOCK_API_URL)
        .post('/sessions/sid-1/disclaimers', (body) => {
          bodies.push(body);
          return true;
        })
        .times(3)
        .reply(200, recorded);
      const { service } = getService();
      const params = {
        sessionId: 'sid-1',
        idOS: [{ key: 'idos-tos', version: '1' }],
        kycProvider: [{ key: 'sumsub-tos', version: '1' }],
        credentialReusabilityConsentGiven: true,
      };

      await service.submitSessionDisclaimers({
        ...params,
        kycConsumer: [
          { key: 'kalshi_exchange_rulebook', version: 'current' },
          { key: 'kalshi_privacy_policy', version: 'current' },
        ],
      });
      await service.submitSessionDisclaimers({ ...params, kycConsumer: [] });
      await service.submitSessionDisclaimers(params);

      expect(bodies).toMatchInlineSnapshot(`
        [
          {
            "credentialReusabilityConsentGiven": true,
            "idOS": [
              {
                "key": "idos-tos",
                "version": "1",
              },
            ],
            "kycConsumer": [
              {
                "key": "kalshi_exchange_rulebook",
                "version": "current",
              },
              {
                "key": "kalshi_privacy_policy",
                "version": "current",
              },
            ],
            "kycProvider": [
              {
                "key": "sumsub-tos",
                "version": "1",
              },
            ],
          },
          {
            "credentialReusabilityConsentGiven": true,
            "idOS": [
              {
                "key": "idos-tos",
                "version": "1",
              },
            ],
            "kycConsumer": [],
            "kycProvider": [
              {
                "key": "sumsub-tos",
                "version": "1",
              },
            ],
          },
          {
            "credentialReusabilityConsentGiven": true,
            "idOS": [
              {
                "key": "idos-tos",
                "version": "1",
              },
            ],
            "kycProvider": [
              {
                "key": "sumsub-tos",
                "version": "1",
              },
            ],
          },
        ]
      `);
    });

    it('throws on a malformed response', async () => {
      nock(MOCK_API_URL).post('/sessions/sid-1/disclaimers').reply(200, {});
      const { service } = getService();

      await expect(
        service.submitSessionDisclaimers({
          sessionId: 'sid-1',
          idOS: [],
          kycProvider: [],
          credentialReusabilityConsentGiven: false,
        }),
      ).rejects.toThrow(
        /Malformed response received from session disclaimers API/u,
      );
    });

    it('throws an HttpError on a non-ok response', async () => {
      nock(MOCK_API_URL).post('/sessions/sid-1/disclaimers').reply(409);
      const { service } = getService();

      await expect(
        service.submitSessionDisclaimers({
          sessionId: 'sid-1',
          idOS: [{ key: 'idos-tos', version: '1' }],
          kycProvider: [],
          credentialReusabilityConsentGiven: false,
        }),
      ).rejects.toThrow(/failed with status '409'/u);
    });

    it('treats a 204 response as empty and fails catalog validation', async () => {
      nock(MOCK_API_URL).post('/sessions/sid-1/disclaimers').reply(204);
      const { service } = getService();

      await expect(
        service.submitSessionDisclaimers({
          sessionId: 'sid-1',
          idOS: [],
          kycProvider: [],
          credentialReusabilityConsentGiven: false,
        }),
      ).rejects.toThrow(
        /Malformed response received from session disclaimers API/u,
      );
    });
  });

  describe('createUkycSession vendorId', () => {
    const encryptionSchema: EncryptionSchema = {
      serverPublicKey: { kty: 'OKP', crv: 'X25519', x: 'spk-x' },
      jwtChain: 'jwt.chain.sig',
    };

    it('defaults vendorId to moonpay and forwards vendorMetadata', async () => {
      const response = {
        sessionId: 'sid',
        encryptionDataKey: encryptionSchema,
        ukycCapabilityToken: encryptionSchema,
      };
      nock(MOCK_API_URL)
        .post('/sessions', {
          vendorId: 'moonpay',
          vendorUserId: 'mockedId',
          sessionClientPublicKey: SESSION_CLIENT_PUBLIC_KEY,
          residenceCountry: RESIDENCE_COUNTRY,
          vendorMetadata: { moonPayAccessToken: 'tok' },
        })
        .reply(200, response);
      const { service } = getService();

      expect(
        await service.createUkycSession({
          sessionClientPublicKey: SESSION_CLIENT_PUBLIC_KEY,
          residenceCountry: RESIDENCE_COUNTRY,
          vendorMetadata: { moonPayAccessToken: 'tok' },
          aal2Token: AAL2_TOKEN,
        }),
      ).toStrictEqual(response);
    });

    it('sends vendor iron with empty vendorMetadata when omitted', async () => {
      const response = {
        sessionId: 'sid-iron',
        encryptionDataKey: encryptionSchema,
        ukycCapabilityToken: encryptionSchema,
      };
      nock(MOCK_API_URL)
        .post('/sessions', {
          vendorId: 'iron',
          vendorUserId: 'mockedId',
          sessionClientPublicKey: SESSION_CLIENT_PUBLIC_KEY,
          residenceCountry: RESIDENCE_COUNTRY,
          vendorMetadata: {},
        })
        .reply(200, response);
      const { service } = getService();

      expect(
        await service.createUkycSession({
          sessionClientPublicKey: SESSION_CLIENT_PUBLIC_KEY,
          residenceCountry: RESIDENCE_COUNTRY,
          vendor: 'iron',
          aal2Token: AAL2_TOKEN,
        }),
      ).toStrictEqual(response);
    });
  });

  describe('baseUrl', () => {
    it('uses the provided baseUrl for requests', async () => {
      const customUrl = 'https://kyc-api.local.test';
      const disclaimers = [
        { id: '1', display_name: 'Terms', url: 'https://t' },
      ];
      nock(customUrl)
        .get('/vendors/moonpay/disclaimers')
        .query({ country: 'USA' })
        .reply(200, disclaimers);
      const { service } = getService({ baseUrl: customUrl });

      expect(
        await service.fetchVendorDisclaimers({ country: 'USA' }),
      ).toStrictEqual(disclaimers);
    });

    it('throws when baseUrl is empty', () => {
      expect(() => getService({ baseUrl: '' })).toThrow(
        'KycService: baseUrl is required',
      );
    });
  });

  describe('messenger actions', () => {
    it('exposes methods as messenger actions', async () => {
      nock(MOCK_API_URL)
        .get('/vendors/moonpay/disclaimers')
        .query({ country: 'USA' })
        .reply(200, []);
      const { rootMessenger } = getService();

      expect(
        await rootMessenger.call('KycService:fetchVendorDisclaimers', {
          country: 'USA',
        }),
      ).toStrictEqual([]);
    });
  });
});

type RootMessenger = Messenger<
  MockAnyNamespace,
  MessengerActions<KycServiceMessenger>,
  MessengerEvents<KycServiceMessenger>
>;

/**
 * Constructs the service under test with mocked auth + geo handlers.
 *
 * @param args - Options.
 * @param args.bearerToken - The bearer token the auth handler returns.
 * @param args.geolocation - The location the geolocation handler returns.
 * @param args.defaultPolicy - When true, omit `policyOptions` to use defaults.
 * @param args.baseUrl - Base URL of the KYC API.
 * @param args.idosEnclaveBaseUrl - idOS enclave base URL; `null` omits the
 * option so the service falls back to an empty string.
 * @param args.idosRelayBaseUrl - idOS relay base URL; `null` omits the option
 * so the service falls back to an empty string.
 * @param args.omitFetch - When true, omit the `fetch` option so the service
 * falls back to the runtime's native `fetch`.
 * @returns The service, root messenger, and service messenger.
 */
function getService({
  bearerToken = 'test-bearer',
  geolocation = 'US-NY',
  defaultPolicy = false,
  baseUrl = MOCK_API_URL,
  // `null` means "omit the option entirely" (exercises the constructor's
  // `?? ''` fallback); omitting the field defaults to the mock idOS enclave URL.
  idosEnclaveBaseUrl = MOCK_IDOS_ENCLAVE_URL,
  // Same `null` omission convention as `idosEnclaveBaseUrl`.
  idosRelayBaseUrl = MOCK_IDOS_RELAY_URL,
  // When true, omit the `fetch` option so the service falls back to the
  // runtime's native `fetch` (which nock intercepts).
  omitFetch = false,
}: {
  bearerToken?: string;
  geolocation?: string | null;
  defaultPolicy?: boolean;
  baseUrl?: string;
  idosEnclaveBaseUrl?: string | null;
  idosRelayBaseUrl?: string | null;
  omitFetch?: boolean;
} = {}): {
  service: KycService;
  rootMessenger: RootMessenger;
  messenger: KycServiceMessenger;
} {
  const rootMessenger: RootMessenger = new Messenger({
    namespace: MOCK_ANY_NAMESPACE,
  });
  const messenger: KycServiceMessenger = new Messenger({
    namespace: 'KycService',
    parent: rootMessenger,
  });
  rootMessenger.delegate({
    actions: [
      'AuthenticationController:getBearerToken',
      'GeolocationController:getGeolocation',
    ],
    events: [],
    messenger,
  });
  rootMessenger.registerActionHandler(
    'AuthenticationController:getBearerToken',
    async () => bearerToken,
  );
  rootMessenger.registerActionHandler(
    'GeolocationController:getGeolocation',
    async () => geolocation as string,
  );

  const service = new KycService({
    ...(omitFetch ? {} : { fetch }),
    messenger,
    baseUrl,
    ...(idosEnclaveBaseUrl === null ? {} : { idosEnclaveBaseUrl }),
    ...(idosRelayBaseUrl === null ? {} : { idosRelayBaseUrl }),
    ...(defaultPolicy ? {} : { policyOptions: { maxRetries: 0 } }),
  });
  services.push(service);

  return { service, rootMessenger, messenger };
}
