import type { CreateServicePolicyOptions } from '@metamask/base-data-service';
import { ConstantBackoff } from '@metamask/base-data-service';
import { HttpError } from '@metamask/controller-utils';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MessengerActions,
  MessengerEvents,
  MockAnyNamespace,
} from '@metamask/messenger';
import nock from 'nock';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  extractPixDepositInstructions,
  extractSepaDepositInstructions,
  extractUsBankDepositInstructions,
  mapNeoBankAutorampToRemoteSnapshot,
  NeoBankService,
} from './NeoBankService.js';
import type { NeoBankServiceMessenger } from './NeoBankService.js';
import { RampsEnvironment } from './RampsService.js';
import { WalletRegistrationError } from './wallet-registration-service.js';

const STAGING_BASE = 'https://on-ramp.uat-api.cx.metamask.io';

type RootMessenger = Messenger<
  MockAnyNamespace,
  MessengerActions<NeoBankServiceMessenger>,
  MessengerEvents<NeoBankServiceMessenger>
>;

const MOCK_AUTORAMP_RESPONSE = {
  id: 'ar-1',
  customer_id: 'cust-1',
  status: 'Authorized',
  wallet_address: '0xabc',
};

const isAutorampTransactionQuery = (
  query: Record<string, string | string[] | undefined>,
  pageSize?: string,
): boolean => {
  const pageMatches =
    pageSize === undefined ? true : query.page_size === pageSize;
  return (
    query.autoramp_id === 'ar-1' && query.sort_order === 'desc' && pageMatches
  );
};

/**
 * Builds a NeoBankService with AuthenticationController bearer auth stubbed.
 *
 * @param options - Optional constructor overrides.
 * @param options.environment - Ramp environment for host selection.
 * @param options.baseUrlOverride - Overrides the environment-derived host.
 * @param options.omitDefaults - Pass `true` to exercise constructor defaulted
 * parameters (`environment`, `policyOptions`).
 * @param options.policyOptions - Retry/circuit policy overrides. Defaults to
 * `{ maxRetries: 0 }` so tests fail fast unless they opt into retries.
 * @param options.canonicalProfileId - Canonical profile id returned by the
 * stubbed `AuthenticationController:getSessionProfile` (wallet registration).
 * Pass a function to change it between calls.
 * @returns The service instance, its messenger and the root messenger.
 */
function createService(options?: {
  environment?: RampsEnvironment;
  baseUrlOverride?: string;
  omitDefaults?: boolean;
  policyOptions?: CreateServicePolicyOptions;
  canonicalProfileId?: string | (() => string);
}): {
  service: NeoBankService;
  messenger: NeoBankServiceMessenger;
  rootMessenger: RootMessenger;
} {
  const rootMessenger: RootMessenger = new Messenger({
    namespace: MOCK_ANY_NAMESPACE,
  });
  rootMessenger.registerActionHandler(
    'AuthenticationController:getBearerToken',
    async () => 'test-token',
  );
  const profileIdOption = options?.canonicalProfileId ?? 'canonical-profile-1';
  rootMessenger.registerActionHandler(
    'AuthenticationController:getSessionProfile',
    async () => {
      const canonicalProfileId =
        typeof profileIdOption === 'function'
          ? profileIdOption()
          : profileIdOption;
      return {
        identifierId: 'id-1',
        profileId: canonicalProfileId,
        canonicalProfileId,
        metaMetricsId: 'mm-1',
      };
    },
  );

  const messenger = new Messenger({
    namespace: 'NeoBankService',
    parent: rootMessenger,
  }) as unknown as NeoBankServiceMessenger;
  rootMessenger.delegate({
    messenger,
    actions: [
      'AuthenticationController:getBearerToken',
      'AuthenticationController:getSessionProfile',
    ],
  });

  const service = options?.omitDefaults
    ? new NeoBankService({
        messenger,
        context: 'test',
        fetch: globalThis.fetch.bind(globalThis),
        baseUrlOverride: options.baseUrlOverride,
      })
    : new NeoBankService({
        messenger,
        environment: options?.environment ?? RampsEnvironment.Staging,
        context: 'test',
        fetch: globalThis.fetch.bind(globalThis),
        policyOptions: options?.policyOptions ?? { maxRetries: 0 },
        baseUrlOverride: options?.baseUrlOverride,
      });

  return { service, messenger, rootMessenger };
}

describe('NeoBankService', () => {
  afterEach(() => {
    nock.cleanAll();
  });

  describe('mapNeoBankAutorampToRemoteSnapshot', () => {
    it('maps MoonPay-shaped fields into a remote snapshot', () => {
      expect(
        mapNeoBankAutorampToRemoteSnapshot({
          id: 'ar-1',
          customer_id: 'cust-1',
          status: 'Approved',
          wallet_address: '0xabc',
          deposit_rails: [{ type: 'Iban' }],
        }),
      ).toStrictEqual({
        id: 'ar-1',
        customerId: 'cust-1',
        walletAddress: '0xabc',
        status: 'Approved',
        depositRailsSummary: { ready: true },
      });
    });

    it('falls back to recipient_account.address when wallet_address is absent', () => {
      expect(
        mapNeoBankAutorampToRemoteSnapshot({
          id: 'ar-1',
          customer_id: 'cust-1',
          status: 'Pending',
          recipient_account: { address: '0xfrom-recipient' },
        }),
      ).toMatchObject({
        walletAddress: '0xfrom-recipient',
        depositRailsSummary: undefined,
      });
    });

    it('falls back to recipient.address when recipient_account is absent', () => {
      expect(
        mapNeoBankAutorampToRemoteSnapshot({
          id: 'ar-1',
          customer_id: 'cust-1',
          status: 'Pending',
          recipient: { address: '0xfrom-recipient-field' },
        }),
      ).toMatchObject({
        walletAddress: '0xfrom-recipient-field',
      });
    });

    it.each([
      ['Pix', 'BRL', { type: 'Pix', br_code: '00020126', instruction: 'Pay' }],
      [
        'ACH',
        'USD',
        {
          type: 'ACH',
          recipient_name: 'Jane Doe',
          routing_number: '021000021',
          account_number: '123456789',
          bank_name: 'Lead Bank',
        },
      ],
      ['SEPA', 'EUR', { type: 'SEPA', iban: 'DE89370400440532013000' }],
    ])(
      'reads a complete %s rail as currency %s',
      (_railType, currency, rail) => {
        expect(
          mapNeoBankAutorampToRemoteSnapshot({
            id: 'ar-1',
            status: 'Approved',
            deposit_rails: [null, { type: 'Iban' }, rail],
          }),
        ).toMatchObject({
          depositRailsSummary: { ready: true, currency },
        });
      },
    );

    it('ignores a PIX rail with an empty instruction when a complete ACH rail follows it', () => {
      expect(
        mapNeoBankAutorampToRemoteSnapshot({
          id: 'ar-1',
          status: 'Approved',
          deposit_rails: [
            { type: 'Pix', br_code: '00020126', instruction: '' },
            {
              type: 'ACH',
              recipient_name: 'Jane Doe',
              routing_number: '021000021',
              account_number: '123456789',
              bank_name: 'Lead Bank',
            },
          ],
        }),
      ).toMatchObject({
        depositRailsSummary: { currency: 'USD' },
      });
    });

    it('ignores an incomplete PIX stub when a complete ACH rail follows it', () => {
      expect(
        mapNeoBankAutorampToRemoteSnapshot({
          id: 'ar-1',
          status: 'Approved',
          deposit_rails: [
            { type: 'Pix' },
            {
              type: 'ACH',
              recipient_name: 'Jane Doe',
              routing_number: '021000021',
              account_number: '123456789',
              bank_name: 'Lead Bank',
            },
          ],
        }),
      ).toMatchObject({
        depositRailsSummary: { currency: 'USD' },
      });
    });

    it('marks deposit rails not ready when Approved without rails', () => {
      expect(
        mapNeoBankAutorampToRemoteSnapshot({
          id: 'ar-1',
          customer_id: 'cust-1',
          status: 'Approved',
        }),
      ).toMatchObject({
        depositRailsSummary: { ready: false },
      });
    });
  });

  describe('extractPixDepositInstructions', () => {
    it('returns null for a non-array deposit_rails value', () => {
      expect(extractPixDepositInstructions(undefined)).toBeNull();
      expect(extractPixDepositInstructions(null)).toBeNull();
    });

    it('skips non-object rails and non-Pix rails', () => {
      expect(
        extractPixDepositInstructions([
          null,
          'skip',
          { type: 'Iban', br_code: 'iban' },
          { type: 'Pix', br_code: '', instruction: 'Pay' },
          {
            type: 'Pix',
            br_code: '00020126',
            instruction: 'Pay with PIX',
            pix_key: 'pix@example.com',
            expires_at: '2026-12-01T00:00:00Z',
          },
        ]),
      ).toStrictEqual({
        brCode: '00020126',
        instruction: 'Pay with PIX',
        pixKey: 'pix@example.com',
        expiresAt: '2026-12-01T00:00:00Z',
      });
    });
  });

  describe('extractUsBankDepositInstructions', () => {
    const achRail = {
      type: 'ACH',
      recipient_name: 'Jane Doe',
      routing_number: '021000021',
      account_number: '123456789',
      bank_name: 'Lead Bank',
      bank_address: '1801 Main St, Kansas City, MO',
      recipient_address: '1 Market St, San Francisco, CA',
    };

    it('returns null for a non-array deposit_rails value', () => {
      expect(extractUsBankDepositInstructions(undefined)).toBeNull();
      expect(extractUsBankDepositInstructions({})).toBeNull();
    });

    it('reads an ACH rail', () => {
      expect(extractUsBankDepositInstructions([achRail])).toStrictEqual({
        rail: 'ACH',
        accountHolder: 'Jane Doe',
        routingNumber: '021000021',
        accountNumber: '123456789',
        bankName: 'Lead Bank',
        bankAddress: '1801 Main St, Kansas City, MO',
        accountHolderAddress: '1 Market St, San Francisco, CA',
      });
    });

    it('prefers ACH over a Wire rail listed first', () => {
      expect(
        extractUsBankDepositInstructions([
          { ...achRail, type: 'Wire', account_number: 'wire-account' },
          achRail,
        ]),
      ).toMatchObject({ rail: 'ACH', accountNumber: '123456789' });
    });

    it('skips incomplete rails and omits missing addresses', () => {
      expect(
        extractUsBankDepositInstructions([
          null,
          { type: 'Pix', br_code: '00020126' },
          { ...achRail, routing_number: '' },
          {
            type: 'FedNow',
            recipient_name: 'Jane Doe',
            routing_number: '021000021',
            account_number: '987654321',
            bank_name: 'Lead Bank',
          },
        ]),
      ).toStrictEqual({
        rail: 'FedNow',
        accountHolder: 'Jane Doe',
        routingNumber: '021000021',
        accountNumber: '987654321',
        bankName: 'Lead Bank',
      });
    });

    it('returns null when no US rail is complete', () => {
      expect(
        extractUsBankDepositInstructions([{ ...achRail, bank_name: 7 }]),
      ).toBeNull();
    });
  });

  describe('extractSepaDepositInstructions', () => {
    const sepaRail = {
      type: 'SEPA',
      iban: 'DE89370400440532013000',
      bic: 'DEUTDEFF',
      beneficiary_name: 'Jane Doe',
      name: 'Banking Circle S.A. – German Branch',
      address: 'Maximilianstraße 54, 80538 München',
      phone: '+352 4015-1',
    };

    it('returns null for a non-array deposit_rails value', () => {
      expect(extractSepaDepositInstructions(undefined)).toBeNull();
      expect(extractSepaDepositInstructions({})).toBeNull();
    });

    it('reads a full SEPA rail', () => {
      expect(extractSepaDepositInstructions([sepaRail])).toStrictEqual({
        iban: 'DE89370400440532013000',
        bic: 'DEUTDEFF',
        accountHolder: 'Jane Doe',
        bankName: 'Banking Circle S.A. – German Branch',
        bankAddress: 'Maximilianstraße 54, 80538 München',
      });
    });

    it('sets only the IBAN when the other fields are missing', () => {
      expect(
        extractSepaDepositInstructions([{ type: 'SEPA', iban: 'DE89' }]),
      ).toStrictEqual({ iban: 'DE89' });
    });

    it('returns null when the IBAN is missing or empty', () => {
      expect(extractSepaDepositInstructions([{ type: 'SEPA' }])).toBeNull();
      expect(
        extractSepaDepositInstructions([{ ...sepaRail, iban: '' }]),
      ).toBeNull();
      expect(
        extractSepaDepositInstructions([{ ...sepaRail, iban: '   ' }]),
      ).toBeNull();
    });

    it('strips whitespace from the IBAN', () => {
      expect(
        extractSepaDepositInstructions([
          { ...sepaRail, iban: 'DE89 3704 0044 0532 0130 00' },
        ]),
      ).toStrictEqual({
        iban: 'DE89370400440532013000',
        bic: 'DEUTDEFF',
        accountHolder: 'Jane Doe',
        bankName: 'Banking Circle S.A. – German Branch',
        bankAddress: 'Maximilianstraße 54, 80538 München',
      });
    });

    it('skips non-object rails and other rail types', () => {
      expect(
        extractSepaDepositInstructions([
          null,
          'skip',
          { type: 'Iban', iban: 'GB33BUKB20201555555555' },
          { type: 'ACH', account_number: '123456789' },
          sepaRail,
        ]),
      ).toStrictEqual({
        iban: 'DE89370400440532013000',
        bic: 'DEUTDEFF',
        accountHolder: 'Jane Doe',
        bankName: 'Banking Circle S.A. – German Branch',
        bankAddress: 'Maximilianstraße 54, 80538 München',
      });
    });
  });

  describe('getAutoramp', () => {
    it('gets /neobank/autoramps/{id} with bearer auth', async () => {
      const scope = nock(STAGING_BASE)
        .get(/\/neobank\/autoramps\/ar-1/u)
        .matchHeader('Authorization', 'Bearer test-token')
        .reply(200, {
          id: 'ar-1',
          customer_id: 'cust-1',
          status: 'Authorized',
          wallet_address: '0xabc',
        });

      const { service } = createService();
      const snapshot = await service.getAutoramp('ar-1');

      expect(scope.isDone()).toBe(true);
      expect(snapshot).toMatchObject({
        id: 'ar-1',
        customerId: 'cust-1',
        status: 'Authorized',
        walletAddress: '0xabc',
      });
    });

    it('throws HttpError when the proxy returns a non-2xx status', async () => {
      nock(STAGING_BASE)
        .get(/\/neobank\/autoramps\/missing/u)
        .reply(404);

      const { service } = createService();
      await expect(service.getAutoramp('missing')).rejects.toThrow(
        /failed with status '404'/u,
      );
    });

    it('retries a 429 then succeeds', async () => {
      const scope = nock(STAGING_BASE)
        .get(/\/neobank\/autoramps\/ar-1/u)
        .reply(429)
        .get(/\/neobank\/autoramps\/ar-1/u)
        .reply(200, {
          id: 'ar-1',
          customer_id: 'cust-1',
          status: 'Authorized',
        });

      const { service } = createService({
        policyOptions: {
          maxRetries: 1,
          backoff: new ConstantBackoff(0),
        },
      });
      const snapshot = await service.getAutoramp('ar-1');

      expect(scope.isDone()).toBe(true);
      expect(snapshot.id).toBe('ar-1');
    });

    it('retries a network error then succeeds', async () => {
      const scope = nock(STAGING_BASE)
        .get(/\/neobank\/autoramps\/ar-1/u)
        .replyWithError('ECONNRESET')
        .get(/\/neobank\/autoramps\/ar-1/u)
        .reply(200, {
          id: 'ar-1',
          customer_id: 'cust-1',
          status: 'Authorized',
        });

      const { service } = createService({
        policyOptions: {
          maxRetries: 1,
          backoff: new ConstantBackoff(0),
        },
      });
      const snapshot = await service.getAutoramp('ar-1');

      expect(scope.isDone()).toBe(true);
      expect(snapshot.id).toBe('ar-1');
    });

    it('throws when the response body is malformed', async () => {
      nock(STAGING_BASE)
        .get(/\/neobank\/autoramps\/ar-1/u)
        .reply(200, { status: 'Authorized' });

      const { service } = createService();
      await expect(service.getAutoramp('ar-1')).rejects.toThrow(
        /Query function for "NeoBankService:getAutoramp" returned an unexpected response/u,
      );
    });
  });

  describe('getAutoramps', () => {
    it('gets and maps all autoramps for the authenticated customer', async () => {
      const scope = nock(STAGING_BASE)
        .get('/neobank/autoramps')
        .query(true)
        .matchHeader('Authorization', 'Bearer test-token')
        .reply(200, [
          {
            id: 'ar-1',
            customer_id: 'cust-1',
            status: 'Approved',
            wallet_address: '0xabc',
          },
          {
            id: 'ar-2',
            customer_id: 'cust-1',
            status: 'Authorized',
            recipient_account: { address: '0xdef' },
          },
        ]);

      const { service } = createService();

      expect(await service.getAutoramps()).toMatchInlineSnapshot(`
        [
          {
            "customerId": "cust-1",
            "depositRailsSummary": {
              "ready": false,
            },
            "id": "ar-1",
            "status": "Approved",
            "walletAddress": "0xabc",
          },
          {
            "customerId": "cust-1",
            "depositRailsSummary": undefined,
            "id": "ar-2",
            "status": "Authorized",
            "walletAddress": "0xdef",
          },
        ]
      `);
      expect(scope.isDone()).toBe(true);
    });

    it('rejects a malformed list response', async () => {
      nock(STAGING_BASE)
        .get('/neobank/autoramps')
        .query(true)
        .reply(200, { autoramps: [] });

      const { service } = createService();

      await expect(service.getAutoramps()).rejects.toThrow(
        /Query function for "NeoBankService:getAutoramps" returned an unexpected response/u,
      );
    });

    it('unwraps a paged list', async () => {
      nock(STAGING_BASE)
        .get('/neobank/autoramps')
        .query(true)
        .reply(200, {
          items: [
            {
              id: 'ar-1',
              customer_id: 'cust-1',
              status: 'Approved',
              wallet_address: '0xabc',
            },
          ],
        });

      const { service } = createService();

      expect(await service.getAutoramps()).toMatchObject([
        { id: 'ar-1', customerId: 'cust-1', walletAddress: '0xabc' },
      ]);
    });

    it('follows cursors for one customer until the list is complete', async () => {
      const firstPage = nock(STAGING_BASE)
        .get('/neobank/autoramps')
        .query(
          (query) =>
            query.customer_id === 'cust-1' &&
            query.page_size === '100' &&
            query.cursor === undefined,
        )
        .reply(200, {
          items: [
            {
              id: 'ar-1',
              customer_id: 'cust-1',
              status: 'Approved',
              wallet_address: '0xabc',
            },
          ],
          cursor: 'page-2',
        });
      const secondPage = nock(STAGING_BASE)
        .get('/neobank/autoramps')
        .query(
          (query) =>
            query.customer_id === 'cust-1' &&
            query.page_size === '100' &&
            query.cursor === 'page-2',
        )
        .reply(200, {
          items: [
            {
              id: 'ar-2',
              customer_id: 'cust-1',
              status: 'Authorized',
              wallet_address: '0xdef',
            },
          ],
        });

      const { service } = createService();

      expect(
        await service.getAutoramps({ customerId: 'cust-1' }),
      ).toMatchObject([
        { id: 'ar-1', walletAddress: '0xabc' },
        { id: 'ar-2', walletAddress: '0xdef' },
      ]);
      expect(firstPage.isDone()).toBe(true);
      expect(secondPage.isDone()).toBe(true);
    });

    it('stops when a cursor repeats', async () => {
      let calls = 0;
      nock(STAGING_BASE)
        .get('/neobank/autoramps')
        .query(true)
        .times(3)
        .reply(() => {
          calls += 1;
          return [
            200,
            {
              items: [
                {
                  id: `ar-${calls}`,
                  customer_id: 'cust-1',
                  status: 'Approved',
                  wallet_address: '0xabc',
                },
              ],
              cursor: 'same-cursor',
            },
          ];
        });

      const { service } = createService();

      expect(
        await service.getAutoramps({ customerId: 'cust-1' }),
      ).toMatchObject([{ id: 'ar-1' }, { id: 'ar-2' }]);
      expect(calls).toBe(2);
    });
  });

  describe('getPixDepositInstructions', () => {
    it('reads the PIX rail from the autoramp', async () => {
      nock(STAGING_BASE)
        .get('/neobank/autoramps/ar-1')
        .query(true)
        .reply(200, {
          id: 'ar-1',
          status: 'Approved',
          deposit_rails: [
            {
              type: 'Pix',
              br_code: '00020126',
              instruction: 'Pay with PIX',
              pix_key: 'pix@example.com',
            },
          ],
        });

      const { service } = createService();

      expect(await service.getPixDepositInstructions('ar-1')).toStrictEqual({
        brCode: '00020126',
        instruction: 'Pay with PIX',
        pixKey: 'pix@example.com',
      });
    });

    it('returns null when no PIX rail is present', async () => {
      nock(STAGING_BASE)
        .get('/neobank/autoramps/ar-1')
        .query(true)
        .reply(200, { id: 'ar-1', status: 'Created', deposit_rails: [] });

      const { service } = createService();

      expect(await service.getPixDepositInstructions('ar-1')).toBeNull();
    });

    it('throws when the autoramp response is not an object', async () => {
      nock(STAGING_BASE)
        .get('/neobank/autoramps/ar-1')
        .query(true)
        .reply(200, 'null', { 'Content-Type': 'application/json' });

      const { service } = createService();

      await expect(service.getPixDepositInstructions('ar-1')).rejects.toThrow(
        /Query function for "NeoBankService:getPixDepositInstructions" returned an unexpected response/u,
      );
    });
  });

  describe('getDepositInstructions', () => {
    it('returns the PIX rail when present', async () => {
      nock(STAGING_BASE)
        .get('/neobank/autoramps/ar-1')
        .query(true)
        .reply(200, {
          id: 'ar-1',
          status: 'Approved',
          deposit_rails: [
            { type: 'Pix', br_code: '00020126', instruction: 'Pay with PIX' },
          ],
        });

      const { service } = createService();

      expect(await service.getDepositInstructions('ar-1')).toStrictEqual({
        type: 'Pix',
        brCode: '00020126',
        instruction: 'Pay with PIX',
      });
    });

    it('returns a US bank rail when there is no PIX rail', async () => {
      nock(STAGING_BASE)
        .get('/neobank/autoramps/ar-1')
        .query(true)
        .reply(200, {
          id: 'ar-1',
          status: 'Approved',
          deposit_rails: [
            {
              type: 'ACH',
              recipient_name: 'Jane Doe',
              routing_number: '021000021',
              account_number: '123456789',
              bank_name: 'Lead Bank',
            },
          ],
        });

      const { service } = createService();

      expect(await service.getDepositInstructions('ar-1')).toStrictEqual({
        type: 'UsBank',
        rail: 'ACH',
        accountHolder: 'Jane Doe',
        routingNumber: '021000021',
        accountNumber: '123456789',
        bankName: 'Lead Bank',
      });
    });

    it('returns the SEPA rail when present', async () => {
      nock(STAGING_BASE)
        .get('/neobank/autoramps/ar-1')
        .query(true)
        .reply(200, {
          id: 'ar-1',
          status: 'Approved',
          deposit_rails: [
            {
              type: 'SEPA',
              iban: 'DE89 3704 0044 0532 0130 00',
              bic: 'DEUTDEFF',
              beneficiary_name: 'Jane Doe',
              name: 'Banking Circle S.A. – German Branch',
              address: 'Maximilianstraße 54, 80538 München',
            },
          ],
        });

      const { service } = createService();

      expect(await service.getDepositInstructions('ar-1')).toStrictEqual({
        type: 'Sepa',
        iban: 'DE89370400440532013000',
        bic: 'DEUTDEFF',
        accountHolder: 'Jane Doe',
        bankName: 'Banking Circle S.A. – German Branch',
        bankAddress: 'Maximilianstraße 54, 80538 München',
      });
    });

    it('includes the inbound payment reference on the SEPA rail', async () => {
      nock(STAGING_BASE)
        .get('/neobank/autoramps/ar-1')
        .query(true)
        .reply(200, {
          id: 'ar-1',
          status: 'Approved',
          inbound_payment_reference: 'IR-K7M2QX',
          deposit_rails: [{ type: 'SEPA', iban: 'DE89370400440532013000' }],
        });

      const { service } = createService();

      expect(await service.getDepositInstructions('ar-1')).toStrictEqual({
        type: 'Sepa',
        iban: 'DE89370400440532013000',
        paymentReference: 'IR-K7M2QX',
      });
    });

    it.each([null, ''] as const)(
      'omits the inbound payment reference when MoonPay returns %j',
      async (inboundPaymentReference) => {
        nock(STAGING_BASE)
          .get('/neobank/autoramps/ar-1')
          .query(true)
          .reply(200, {
            id: 'ar-1',
            status: 'Approved',
            inbound_payment_reference: inboundPaymentReference,
            deposit_rails: [{ type: 'SEPA', iban: 'DE89370400440532013000' }],
          });

        const { service } = createService();

        expect(await service.getDepositInstructions('ar-1')).toStrictEqual({
          type: 'Sepa',
          iban: 'DE89370400440532013000',
        });
      },
    );

    it.each([true, false] as const)(
      'includes isThirdParty on the SEPA rail when MoonPay returns %j',
      async (isThirdParty) => {
        nock(STAGING_BASE)
          .get('/neobank/autoramps/ar-1')
          .query(true)
          .reply(200, {
            id: 'ar-1',
            status: 'Approved',
            is_third_party: isThirdParty,
            deposit_rails: [{ type: 'SEPA', iban: 'DE89370400440532013000' }],
          });

        const { service } = createService();

        expect(await service.getDepositInstructions('ar-1')).toStrictEqual({
          type: 'Sepa',
          iban: 'DE89370400440532013000',
          isThirdParty,
        });
      },
    );

    it('omits isThirdParty when MoonPay does not return it', async () => {
      nock(STAGING_BASE)
        .get('/neobank/autoramps/ar-1')
        .query(true)
        .reply(200, {
          id: 'ar-1',
          status: 'Approved',
          deposit_rails: [{ type: 'SEPA', iban: 'DE89370400440532013000' }],
        });

      const { service } = createService();

      expect(await service.getDepositInstructions('ar-1')).toStrictEqual({
        type: 'Sepa',
        iban: 'DE89370400440532013000',
      });
    });

    it('prefers PIX over a SEPA rail', async () => {
      nock(STAGING_BASE)
        .get('/neobank/autoramps/ar-1')
        .query(true)
        .reply(200, {
          id: 'ar-1',
          status: 'Approved',
          deposit_rails: [
            { type: 'SEPA', iban: 'DE89370400440532013000' },
            { type: 'Pix', br_code: '00020126', instruction: 'Pay with PIX' },
          ],
        });

      const { service } = createService();

      expect(await service.getDepositInstructions('ar-1')).toMatchObject({
        type: 'Pix',
      });
    });

    it('prefers a US bank rail over a SEPA rail', async () => {
      nock(STAGING_BASE)
        .get('/neobank/autoramps/ar-1')
        .query(true)
        .reply(200, {
          id: 'ar-1',
          status: 'Approved',
          deposit_rails: [
            { type: 'SEPA', iban: 'DE89370400440532013000' },
            {
              type: 'ACH',
              recipient_name: 'Jane Doe',
              routing_number: '021000021',
              account_number: '123456789',
              bank_name: 'Lead Bank',
            },
          ],
        });

      const { service } = createService();

      expect(await service.getDepositInstructions('ar-1')).toMatchObject({
        type: 'UsBank',
        rail: 'ACH',
      });
    });

    it('returns null when no supported rail is complete', async () => {
      nock(STAGING_BASE)
        .get('/neobank/autoramps/ar-1')
        .query(true)
        .reply(200, {
          id: 'ar-1',
          status: 'Approved',
          deposit_rails: [{ type: 'Iban' }, { type: 'SEPA', iban: '' }],
        });

      const { service } = createService();

      expect(await service.getDepositInstructions('ar-1')).toBeNull();
    });

    it('throws when the autoramp response is not an object', async () => {
      nock(STAGING_BASE)
        .get('/neobank/autoramps/ar-1')
        .query(true)
        .reply(200, 'null', { 'Content-Type': 'application/json' });

      const { service } = createService();

      await expect(service.getDepositInstructions('ar-1')).rejects.toThrow(
        /Query function for "NeoBankService:getDepositInstructions" returned an unexpected response/u,
      );
    });
  });

  describe('listAutorampTransactions', () => {
    it('unwraps a paged transaction list', async () => {
      const scope = nock(STAGING_BASE)
        .get('/neobank/autoramp-transactions')
        .query(
          (query) =>
            query.autoramp_id === 'ar-1' && query.sort_order === 'desc',
        )
        .reply(200, {
          items: [
            {
              id: 'tx-1',
              autoramp_id: 'ar-1',
              status: 'Completed',
              created_at: '2026-06-01T00:00:00Z',
              source_amount: {
                amount: '100.00',
                currency: { type: 'Fiat', code: 'BRL' },
              },
              destination_amount: {
                amount: '18.00',
                currency: {
                  type: 'Crypto',
                  token: 'mUSD',
                  blockchain: 'Monad',
                },
              },
            },
          ],
        });

      const { service } = createService();

      expect(await service.listAutorampTransactions('ar-1')).toStrictEqual([
        {
          id: 'tx-1',
          autorampId: 'ar-1',
          status: 'Completed',
          sourceAmount: '100.00',
          destinationAmount: '18.00',
          createdAt: '2026-06-01T00:00:00Z',
        },
      ]);
      expect(scope.isDone()).toBe(true);
    });

    it('leaves optional fields undefined when they are missing or empty', async () => {
      nock(STAGING_BASE)
        .get('/neobank/autoramp-transactions')
        .query(true)
        .reply(200, [
          {
            id: 'tx-1',
            status: 'Pending',
            source_amount: null,
            destination_amount: { amount: '' },
            created_at: '',
          },
        ]);

      const { service } = createService();

      expect(await service.listAutorampTransactions('ar-1')).toStrictEqual([
        {
          id: 'tx-1',
          autorampId: 'ar-1',
          status: 'Pending',
          sourceAmount: undefined,
          destinationAmount: undefined,
          createdAt: undefined,
        },
      ]);
    });

    it('sends page_size when a page size is requested', async () => {
      const scope = nock(STAGING_BASE)
        .get('/neobank/autoramp-transactions')
        .query((query) => isAutorampTransactionQuery(query, '50'))
        .reply(200, { items: [] });

      const { service } = createService();

      expect(
        await service.listAutorampTransactions('ar-1', { pageSize: 50 }),
      ).toStrictEqual([]);
      expect(scope.isDone()).toBe(true);
    });

    it('throws when a transaction is missing an id', async () => {
      nock(STAGING_BASE)
        .get('/neobank/autoramp-transactions')
        .query(
          (query) =>
            query.autoramp_id === 'ar-1' && query.sort_order === 'desc',
        )
        .reply(200, { items: [{ status: 'Completed' }] });

      const { service } = createService();

      await expect(service.listAutorampTransactions('ar-1')).rejects.toThrow(
        /Query function for "NeoBankService:listAutorampTransactions" returned an unexpected response/u,
      );
    });

    it('throws when a transaction is missing status', async () => {
      nock(STAGING_BASE)
        .get('/neobank/autoramp-transactions')
        .query(
          (query) =>
            query.autoramp_id === 'ar-1' && query.sort_order === 'desc',
        )
        .reply(200, { items: [{ id: 'tx-1' }] });

      const { service } = createService();

      await expect(service.listAutorampTransactions('ar-1')).rejects.toThrow(
        /Query function for "NeoBankService:listAutorampTransactions" returned an unexpected response/u,
      );
    });
  });

  describe('registerPixAddress', () => {
    it('posts /neobank/addresses/pix with JSON body and bearer auth', async () => {
      const body = {
        type: 'Pix',
        pix_key: 'user@example.com',
        customer_id: 'cust-1',
      };

      const scope = nock(STAGING_BASE)
        .post('/neobank/addresses/pix', body)
        .query(true)
        .matchHeader('Authorization', 'Bearer test-token')
        .matchHeader('Content-Type', 'application/json')
        .reply(200, { id: 'addr-1', ...body });

      const { service } = createService();
      const result = await service.registerPixAddress(body);

      expect(scope.isDone()).toBe(true);
      expect(result).toMatchObject({ id: 'addr-1' });
    });

    it('forwards Idempotency-Key when provided', async () => {
      const scope = nock(STAGING_BASE)
        .post('/neobank/addresses/pix', { pix_key: 'k' })
        .query(true)
        .matchHeader('Idempotency-Key', 'idem-1')
        .reply(200, { id: 'addr-1' });

      const { service } = createService();
      await service.registerPixAddress(
        { pix_key: 'k' },
        { idempotencyKey: 'idem-1' },
      );

      expect(scope.isDone()).toBe(true);
    });

    it('does not retry a 503 POST even when maxRetries is set', async () => {
      const scope = nock(STAGING_BASE)
        .post('/neobank/addresses/pix')
        .query(true)
        .reply(503, 'unavailable');

      const { service } = createService({
        policyOptions: {
          maxRetries: 3,
          backoff: new ConstantBackoff(0),
        },
      });

      await expect(
        service.registerPixAddress({ pix_key: 'k' }),
      ).rejects.toThrow(/failed with status '503'/u);

      expect(scope.isDone()).toBe(true);
    });
  });

  describe('getAutorampQuote', () => {
    it('gets /neobank/autoramps/quote with query params', async () => {
      const scope = nock(STAGING_BASE)
        .get('/neobank/autoramps/quote')
        .query((query) => {
          return (
            query.amount === '100' &&
            query.currency === 'BRL' &&
            typeof query.sdk === 'string' &&
            typeof query.controller === 'string' &&
            query.context === 'test'
          );
        })
        .matchHeader('Authorization', 'Bearer test-token')
        .reply(200, { quote_id: 'q-1', amount: '100' });

      const { service } = createService();
      const result = await service.getAutorampQuote({
        amount: '100',
        currency: 'BRL',
      });

      expect(scope.isDone()).toBe(true);
      expect(result).toMatchObject({ quote_id: 'q-1' });
    });
  });

  describe('createAutoramp', () => {
    it('posts /neobank/autoramps and maps the Autoramp response', async () => {
      const body = {
        signed_quote: 'sig',
        customer_id: 'cust-1',
      };

      const scope = nock(STAGING_BASE)
        .post('/neobank/autoramps', body)
        .query(true)
        .matchHeader('Authorization', 'Bearer test-token')
        .matchHeader('Content-Type', 'application/json')
        .reply(201, {
          id: 'ar-new',
          customer_id: 'cust-1',
          status: 'Pending',
          wallet_address: '0xdef',
        });

      const { service } = createService();
      const snapshot = await service.createAutoramp(body);

      expect(scope.isDone()).toBe(true);
      expect(snapshot).toMatchObject({
        id: 'ar-new',
        customerId: 'cust-1',
        status: 'Pending',
        walletAddress: '0xdef',
      });
    });

    it('forwards Idempotency-Key when provided', async () => {
      const scope = nock(STAGING_BASE)
        .post('/neobank/autoramps', { signed_quote: 'sig' })
        .query(true)
        .matchHeader('Idempotency-Key', 'create-idem')
        .reply(201, {
          id: 'ar-2',
          customer_id: 'cust-1',
          status: 'Pending',
        });

      const { service } = createService();
      await service.createAutoramp(
        { signed_quote: 'sig' },
        { idempotencyKey: 'create-idem' },
      );

      expect(scope.isDone()).toBe(true);
    });

    it('throws when the response body is malformed', async () => {
      nock(STAGING_BASE)
        .post('/neobank/autoramps')
        .query(true)
        .reply(201, { status: 'Pending' });

      const { service } = createService();
      await expect(
        service.createAutoramp({ signed_quote: 'sig' }),
      ).rejects.toThrow(
        /Mutation function for "NeoBankService:createAutoramp" returned an unexpected response/u,
      );
    });
  });

  describe('getAutorampQuoteForAutoramp', () => {
    it('gets /neobank/autoramps/{id}/quote with query params', async () => {
      const scope = nock(STAGING_BASE)
        .get('/neobank/autoramps/ar-1/quote')
        .query((query) => {
          return query.amount === '50' && query.context === 'test';
        })
        .matchHeader('Authorization', 'Bearer test-token')
        .reply(200, { quote_id: 'q-2' });

      const { service } = createService();
      const result = await service.getAutorampQuoteForAutoramp('ar-1', {
        amount: '50',
      });

      expect(scope.isDone()).toBe(true);
      expect(result).toMatchObject({ quote_id: 'q-2' });
    });
  });

  describe('attachAutorampQuote', () => {
    it('posts /neobank/autoramps/{id}/quotes with JSON body', async () => {
      const body = { signed_quote: 'attach-sig' };

      const scope = nock(STAGING_BASE)
        .post('/neobank/autoramps/ar-1/quotes', body)
        .query(true)
        .matchHeader('Authorization', 'Bearer test-token')
        .matchHeader('Content-Type', 'application/json')
        .reply(200, { quote_id: 'q-attached' });

      const { service } = createService();
      const result = await service.attachAutorampQuote('ar-1', body);

      expect(scope.isDone()).toBe(true);
      expect(result).toMatchObject({ quote_id: 'q-attached' });
    });
  });

  describe('getCustomerByExternalId', () => {
    it('gets /neobank/customers/{external_id}/external', async () => {
      const scope = nock(STAGING_BASE)
        .get('/neobank/customers/ext-1/external')
        .query(true)
        .matchHeader('Authorization', 'Bearer test-token')
        .reply(200, { id: 'cust-1', external_id: 'ext-1' });

      const { service } = createService();
      const result = await service.getCustomerByExternalId('ext-1');

      expect(scope.isDone()).toBe(true);
      expect(result).toMatchObject({ id: 'cust-1', external_id: 'ext-1' });
    });
  });

  describe('getMicrodeposits', () => {
    const CUSTOMER_PATH = '/neobank/customers/canonical-profile-1/external';
    const MICRODEPOSITS_PATH =
      '/neobank/customers/iron-customer-1/microdeposits';

    /**
     * Stubs the customer lookup that `getMicrodeposits` performs first.
     *
     * @returns The nock scope for the lookup.
     */
    function mockCustomerLookup(): nock.Scope {
      return nock(STAGING_BASE)
        .get(CUSTOMER_PATH)
        .reply(200, { id: 'iron-customer-1' });
    }

    it('returns the microdeposit array unchanged', async () => {
      const microdeposits = [
        {
          amount: '0.34',
          currency_code: 'USD',
          created_at: '2026-06-01T12:00:00Z',
          counterparty_name: 'Test Bank',
        },
        {
          amount: '0.12',
          currency_code: 'USD',
          created_at: '2026-06-01T12:01:00Z',
        },
      ];
      const customerScope = mockCustomerLookup();
      const scope = nock(STAGING_BASE)
        .get(MICRODEPOSITS_PATH)
        .query({ sdk: /.+/u, controller: /.+/u, context: 'test' })
        .matchHeader('Authorization', 'Bearer test-token')
        .reply(200, microdeposits);

      const { service } = createService();

      expect(await service.getMicrodeposits()).toStrictEqual(microdeposits);
      expect(customerScope.isDone()).toBe(true);
      expect(scope.isDone()).toBe(true);
    });

    it('resolves an empty array when MoonPay has no deposits (404)', async () => {
      mockCustomerLookup();
      nock(STAGING_BASE)
        .get(MICRODEPOSITS_PATH)
        .query(true)
        .reply(404, 'not found');

      const { service } = createService();

      expect(await service.getMicrodeposits()).toStrictEqual([]);
    });

    it('resolves an empty array when the customer does not exist yet (404)', async () => {
      const scope = nock(STAGING_BASE)
        .get(CUSTOMER_PATH)
        .reply(404, 'customer not found');

      const { service } = createService();

      expect(await service.getMicrodeposits()).toStrictEqual([]);
      expect(scope.isDone()).toBe(true);
    });

    it('throws an HttpError carrying the upstream body on a 5xx', async () => {
      mockCustomerLookup();
      nock(STAGING_BASE)
        .get(MICRODEPOSITS_PATH)
        .query(true)
        .reply(500, 'upstream exploded');

      const { service } = createService();

      await expect(service.getMicrodeposits()).rejects.toThrow(
        /status '500' - upstream exploded/u,
      );
    });

    it('does not retry a 4xx other than 404', async () => {
      mockCustomerLookup();
      const scope = nock(STAGING_BASE)
        .get(MICRODEPOSITS_PATH)
        .query(true)
        .once()
        .reply(403, 'Customer is not active');

      const { service } = createService({ policyOptions: { maxRetries: 2 } });

      await expect(service.getMicrodeposits()).rejects.toThrow(
        /status '403' - Customer is not active/u,
      );
      expect(scope.isDone()).toBe(true);
    });

    it('throws when the body is not an array', async () => {
      mockCustomerLookup();
      nock(STAGING_BASE)
        .get(MICRODEPOSITS_PATH)
        .query(true)
        .reply(200, { items: [] });

      const { service } = createService();

      await expect(service.getMicrodeposits()).rejects.toThrow(
        /Query function for "NeoBankService:getMicrodeposits" returned an unexpected response/u,
      );
    });

    it('shares one microdeposits request between concurrent calls', async () => {
      nock(STAGING_BASE)
        .get(CUSTOMER_PATH)
        .once()
        .reply(200, { id: 'iron-customer-1' });
      nock(STAGING_BASE).get(MICRODEPOSITS_PATH).query(true).reply(200, []);
      const secondRequest = nock(STAGING_BASE)
        .get(MICRODEPOSITS_PATH)
        .query(true)
        .reply(200, [{ amount: '0.01' }]);
      const { service } = createService();

      const results = await Promise.all([
        service.getMicrodeposits(),
        service.getMicrodeposits(),
      ]);

      expect(results).toStrictEqual([[], []]);
      expect(secondRequest.isDone()).toBe(false);
    });

    it('resolves the customer id once across sequential and concurrent calls', async () => {
      const customerScope = nock(STAGING_BASE)
        .get(CUSTOMER_PATH)
        .once()
        .reply(200, { id: 'iron-customer-1' });
      nock(STAGING_BASE)
        .get(MICRODEPOSITS_PATH)
        .query(true)
        .times(3)
        .reply(200, []);

      const { service } = createService();

      await Promise.all([
        service.getMicrodeposits(),
        service.getMicrodeposits(),
      ]);
      await service.getMicrodeposits();

      expect(customerScope.isDone()).toBe(true);
    });

    it('rethrows customer lookup errors that carry no HTTP status unchanged', async () => {
      const { service } = createService({ canonicalProfileId: '' });

      await expect(service.getMicrodeposits()).rejects.toThrow(
        /Unable to resolve MetaMask canonical profile id/u,
      );
    });

    it('rethrows a WalletRegistrationError without an HTTP status unchanged', async () => {
      nock(STAGING_BASE).get(CUSTOMER_PATH).reply(200, {});
      const { service } = createService();

      await expect(service.getMicrodeposits()).rejects.toBeInstanceOf(
        WalletRegistrationError,
      );
    });

    it('retries the customer lookup after a failed resolution', async () => {
      nock(STAGING_BASE).get(CUSTOMER_PATH).once().reply(500, 'boom');
      const { service } = createService();

      const error = await service
        .getMicrodeposits()
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(HttpError);
      expect(error).toMatchObject({
        httpStatus: 500,
        message:
          "Fetching neo-bank customer lookup failed with status '500' - boom",
      });

      mockCustomerLookup();
      nock(STAGING_BASE).get(MICRODEPOSITS_PATH).query(true).reply(200, []);

      expect(await service.getMicrodeposits()).toStrictEqual([]);
    });
  });

  describe('getCustomerAbilities', () => {
    const CUSTOMER_PATH = '/neobank/customers/canonical-profile-1/external';
    const ABILITIES_PATH = '/neobank/customers/iron-customer-1/abilities';

    const abilities = {
      fiat_deposit: {
        brl: { pix: 'Active', pix_thirdparty: 'Active' },
        usd: { ach: 'Pending', ach_thirdparty: 'Unavailable' },
      },
      fiat_payout: {
        brl: { pix: 'Active', pix_thirdparty: 'Active' },
      },
      currencies: [],
      blocking_abilities: { ach_thirdparty: 'rule engine preflight' },
    };

    /**
     * Stubs the customer lookup that `getCustomerAbilities` performs first.
     *
     * @returns The nock scope for the lookup.
     */
    function mockCustomerLookup(): nock.Scope {
      return nock(STAGING_BASE)
        .get(CUSTOMER_PATH)
        .reply(200, { id: 'iron-customer-1' });
    }

    it('returns the abilities unchanged', async () => {
      const customerScope = mockCustomerLookup();
      const scope = nock(STAGING_BASE)
        .get(ABILITIES_PATH)
        .query({ sdk: /.+/u, controller: /.+/u, context: 'test' })
        .matchHeader('Authorization', 'Bearer test-token')
        .reply(200, abilities);

      const { service } = createService();

      expect(await service.getCustomerAbilities()).toStrictEqual(abilities);
      expect(customerScope.isDone()).toBe(true);
      expect(scope.isDone()).toBe(true);
    });

    it('shares one abilities request between concurrent calls', async () => {
      nock(STAGING_BASE)
        .get(CUSTOMER_PATH)
        .once()
        .reply(200, { id: 'iron-customer-1' });
      nock(STAGING_BASE).get(ABILITIES_PATH).query(true).reply(200, abilities);
      const secondRequest = nock(STAGING_BASE)
        .get(ABILITIES_PATH)
        .query(true)
        .reply(200, { ...abilities, currencies: [{ unexpected: true }] });
      const { service } = createService();

      const results = await Promise.all([
        service.getCustomerAbilities(),
        service.getCustomerAbilities(),
      ]);

      expect(results).toStrictEqual([abilities, abilities]);
      expect(secondRequest.isDone()).toBe(false);
    });

    it('throws an HttpError when the customer does not exist yet (404)', async () => {
      nock(STAGING_BASE).get(CUSTOMER_PATH).reply(404, 'customer not found');

      const { service } = createService();

      await expect(service.getCustomerAbilities()).rejects.toMatchObject({
        httpStatus: 404,
      });
    });

    it('throws an HttpError carrying the upstream body on a 5xx', async () => {
      mockCustomerLookup();
      nock(STAGING_BASE)
        .get(ABILITIES_PATH)
        .query(true)
        .reply(500, 'upstream exploded');

      const { service } = createService();

      await expect(service.getCustomerAbilities()).rejects.toThrow(
        /status '500' - upstream exploded/u,
      );
    });

    it.each([
      ['an array', []],
      ['an object without fiat_deposit', { fiat_payout: {} }],
      ['a null fiat_deposit', { fiat_deposit: null }],
    ])('throws when the body is %s', async (_label, body) => {
      mockCustomerLookup();
      nock(STAGING_BASE).get(ABILITIES_PATH).query(true).reply(200, body);

      const { service } = createService();

      await expect(service.getCustomerAbilities()).rejects.toThrow(
        /Query function for "NeoBankService:getCustomerAbilities" returned an unexpected response/u,
      );
    });

    it('shares the customer id lookup with getMicrodeposits', async () => {
      const customerScope = nock(STAGING_BASE)
        .get(CUSTOMER_PATH)
        .once()
        .reply(200, { id: 'iron-customer-1' });
      nock(STAGING_BASE).get(ABILITIES_PATH).query(true).reply(200, abilities);
      nock(STAGING_BASE)
        .get('/neobank/customers/iron-customer-1/microdeposits')
        .query(true)
        .reply(200, []);

      const { service } = createService();

      await Promise.all([
        service.getCustomerAbilities(),
        service.getMicrodeposits(),
      ]);

      expect(customerScope.isDone()).toBe(true);
    });

    it('looks the customer up again after the session profile changes', async () => {
      let profileId = 'canonical-profile-1';
      mockCustomerLookup();
      nock(STAGING_BASE).get(ABILITIES_PATH).query(true).reply(200, abilities);
      nock(STAGING_BASE)
        .get('/neobank/customers/canonical-profile-2/external')
        .reply(200, { id: 'iron-customer-2' });
      const secondProfileScope = nock(STAGING_BASE)
        .get('/neobank/customers/iron-customer-2/abilities')
        .query(true)
        .reply(200, abilities);

      const { service } = createService({
        canonicalProfileId: () => profileId,
      });

      await service.getCustomerAbilities();
      profileId = 'canonical-profile-2';
      await service.getCustomerAbilities();

      expect(secondProfileScope.isDone()).toBe(true);
    });

    it('keeps the new profile lookup when the old profile lookup fails late', async () => {
      let profileId = 'canonical-profile-1';
      nock(STAGING_BASE)
        .get(CUSTOMER_PATH)
        .delay(50)
        .reply(500, 'old lookup failed');
      const newLookupScope = nock(STAGING_BASE)
        .get('/neobank/customers/canonical-profile-2/external')
        .once()
        .reply(200, { id: 'iron-customer-2' });
      nock(STAGING_BASE)
        .get('/neobank/customers/iron-customer-2/abilities')
        .query(true)
        .times(2)
        .reply(200, abilities);

      const { service } = createService({
        canonicalProfileId: () => profileId,
      });

      const oldProfileCall = service.getCustomerAbilities();
      await new Promise((resolve) => setTimeout(resolve, 0));
      profileId = 'canonical-profile-2';
      await service.getCustomerAbilities();
      await expect(oldProfileCall).rejects.toMatchObject({ httpStatus: 500 });

      expect(await service.getCustomerAbilities()).toStrictEqual(abilities);
      expect(newLookupScope.isDone()).toBe(true);
    });
  });

  describe('Money Account wallet registration', () => {
    it('resolves the Iron customer id via neobank customer lookup', async () => {
      nock(STAGING_BASE)
        .get('/neobank/customers/canonical-profile-1/external')
        .matchHeader('authorization', 'Bearer test-token')
        .reply(200, {
          id: 'iron-customer-1',
          external_id: 'canonical-profile-1',
        });

      const { service } = createService();

      expect(await service.getMoonpayCustomerId()).toBe('iron-customer-1');
    });

    it('checks Monad wallet registration status for a customer', async () => {
      nock(STAGING_BASE)
        .get('/neobank/addresses/crypto/iron-customer-1')
        .query({ filter: 'SelfHosted' })
        .reply(200, []);

      const { service } = createService();

      expect(
        await service.getWalletRegistrationStatus({
          customerId: 'iron-customer-1',
          address: '0xabc',
        }),
      ).toStrictEqual({ type: 'absent' });
    });

    it('submits a signed Monad wallet ownership proof with Idempotency-Key', async () => {
      nock(STAGING_BASE)
        .post(
          '/neobank/addresses/crypto/selfhosted',
          {
            customer_id: 'iron-customer-1',
            address: '0xabc',
            blockchain: 'Monad',
            message: 'ownership message',
            signature: '0xsig',
          },
          { reqheaders: { 'idempotency-key': 'idem-1' } },
        )
        .reply(200, {
          id: 'wallet-1',
          address: '0xabc',
          disabled: false,
        });

      const { service } = createService();

      expect(
        await service.registerSelfHostedWallet({
          customerId: 'iron-customer-1',
          address: '0xabc',
          message: 'ownership message',
          signature: '0xsig',
          idempotencyKey: 'idem-1',
        }),
      ).toMatchObject({
        type: 'registered',
        registration: { id: 'wallet-1', blockchain: 'Monad' },
      });
    });

    it('uses the baseUrlOverride host for wallet routes', async () => {
      const overrideUrl = 'https://on-ramp.dev-api.cx.metamask.io';
      nock(overrideUrl)
        .get('/neobank/customers/canonical-profile-1/external')
        .reply(200, { id: 'iron-customer-1' });

      const { service } = createService({ baseUrlOverride: overrideUrl });

      expect(await service.getMoonpayCustomerId()).toBe('iron-customer-1');
    });

    it('throws when the session profile has no usable external id', async () => {
      const { service } = createService({ canonicalProfileId: '' });

      await expect(service.getMoonpayCustomerId()).rejects.toThrow(
        /Unable to resolve MetaMask canonical profile id/u,
      );
    });

    describe('service policy', () => {
      const retryPolicy = {
        maxRetries: 2,
        backoff: new ConstantBackoff(0),
      };

      it('retries a transient failure of the customer lookup', async () => {
        const scope = nock(STAGING_BASE)
          .get('/neobank/customers/canonical-profile-1/external')
          .reply(503, 'unavailable')
          .get('/neobank/customers/canonical-profile-1/external')
          .reply(200, { id: 'iron-customer-1' });

        const { service } = createService({ policyOptions: retryPolicy });

        expect(await service.getMoonpayCustomerId()).toBe('iron-customer-1');
        expect(scope.isDone()).toBe(true);
      });

      it('does not retry a 4xx of the customer lookup and keeps its error kind', async () => {
        const scope = nock(STAGING_BASE)
          .get('/neobank/customers/canonical-profile-1/external')
          .once()
          .reply(403, 'Customer is not active');

        const { service } = createService({ policyOptions: retryPolicy });

        await expect(service.getMoonpayCustomerId()).rejects.toMatchObject({
          name: 'WalletRegistrationError',
          kind: 'forbidden',
          httpStatus: 403,
        });
        expect(scope.isDone()).toBe(true);
      });

      it('does not retry a malformed customer lookup body', async () => {
        const scope = nock(STAGING_BASE)
          .get('/neobank/customers/canonical-profile-1/external')
          .once()
          .reply(200, { not_id: true });

        const { service } = createService({ policyOptions: retryPolicy });

        await expect(service.getMoonpayCustomerId()).rejects.toMatchObject({
          kind: 'malformedResponse',
        });
        expect(scope.isDone()).toBe(true);
      });

      it('retries a transient failure of the registration status lookup', async () => {
        const scope = nock(STAGING_BASE)
          .get('/neobank/addresses/crypto/iron-customer-1')
          .query({ filter: 'SelfHosted' })
          .reply(503, 'unavailable')
          .get('/neobank/addresses/crypto/iron-customer-1')
          .query({ filter: 'SelfHosted' })
          .reply(200, []);

        const { service } = createService({ policyOptions: retryPolicy });

        expect(
          await service.getWalletRegistrationStatus({
            customerId: 'iron-customer-1',
            address: '0xabc',
          }),
        ).toStrictEqual({ type: 'absent' });
        expect(scope.isDone()).toBe(true);
      });

      it('does not retry a 4xx of the registration status lookup', async () => {
        const scope = nock(STAGING_BASE)
          .get('/neobank/addresses/crypto/iron-customer-1')
          .query({ filter: 'SelfHosted' })
          .once()
          .reply(404, 'unknown customer');

        const { service } = createService({ policyOptions: retryPolicy });

        await expect(
          service.getWalletRegistrationStatus({
            customerId: 'iron-customer-1',
            address: '0xabc',
          }),
        ).rejects.toMatchObject({ kind: 'lookupUnavailable', httpStatus: 404 });
        expect(scope.isDone()).toBe(true);
      });

      it('does not retry a failed registration and keeps its error kind', async () => {
        const scope = nock(STAGING_BASE)
          .post('/neobank/addresses/crypto/selfhosted')
          .once()
          .reply(503, 'unavailable');

        const { service } = createService({ policyOptions: retryPolicy });

        await expect(
          service.registerSelfHostedWallet({
            customerId: 'iron-customer-1',
            address: '0xabc',
            message: 'ownership message',
            signature: '0xsig',
            idempotencyKey: 'idem-1',
          }),
        ).rejects.toMatchObject({ kind: 'transient', httpStatus: 503 });
        expect(scope.isDone()).toBe(true);
      });

      it('surfaces a 409 registration as an ambiguous conflict', async () => {
        nock(STAGING_BASE)
          .post('/neobank/addresses/crypto/selfhosted')
          .once()
          .reply(409, 'already exists');

        const { service } = createService({ policyOptions: retryPolicy });

        await expect(
          service.registerSelfHostedWallet({
            customerId: 'iron-customer-1',
            address: '0xabc',
            message: 'ownership message',
            signature: '0xsig',
          }),
        ).rejects.toMatchObject({ kind: 'conflict', httpStatus: 409 });
      });

      it('shares one in-flight customer lookup between concurrent callers', async () => {
        const scope = nock(STAGING_BASE)
          .get('/neobank/customers/canonical-profile-1/external')
          .delay(20)
          .once()
          .reply(200, { id: 'iron-customer-1' });

        const { service } = createService();

        expect(
          await Promise.all([
            service.getMoonpayCustomerId(),
            service.getMoonpayCustomerId(),
          ]),
        ).toStrictEqual(['iron-customer-1', 'iron-customer-1']);
        expect(scope.isDone()).toBe(true);
      });
    });
  });

  describe('environments and policy hooks', () => {
    it.each([
      [RampsEnvironment.Production, 'https://on-ramp.api.cx.metamask.io'],
      [RampsEnvironment.Development, 'https://on-ramp.dev-api.cx.metamask.io'],
      [RampsEnvironment.Local, 'http://localhost:3000'],
    ] as const)(
      'uses the %s host for getAutoramp',
      async (environment, host) => {
        const scope = nock(host)
          .get(/\/neobank\/autoramps\/ar-1/u)
          .reply(200, {
            id: 'ar-1',
            customer_id: 'cust-1',
            status: 'Authorized',
          });

        const { service } = createService({ environment });
        await service.getAutoramp('ar-1');

        expect(scope.isDone()).toBe(true);
      },
    );

    it('uses constructor defaults for environment and policyOptions', async () => {
      const scope = nock(STAGING_BASE)
        .get(/\/neobank\/autoramps\/ar-1/u)
        .reply(200, {
          id: 'ar-1',
          customer_id: 'cust-1',
          status: 'Authorized',
        });

      const { service } = createService({ omitDefaults: true });
      await service.getAutoramp('ar-1');

      expect(scope.isDone()).toBe(true);
    });

    it('calls getAutorampQuote and getAutorampQuoteForAutoramp without query', async () => {
      const quoteScope = nock(STAGING_BASE)
        .get('/neobank/autoramps/quote')
        .query(true)
        .reply(200, { quote_id: 'q-default' });
      const forAutorampScope = nock(STAGING_BASE)
        .get('/neobank/autoramps/ar-1/quote')
        .query(true)
        .reply(200, { quote_id: 'q-for-ar' });

      const { service } = createService();
      await service.getAutorampQuote();
      await service.getAutorampQuoteForAutoramp('ar-1');

      expect(quoteScope.isDone()).toBe(true);
      expect(forAutorampScope.isDone()).toBe(true);
    });

    it('uses baseUrlOverride when provided', async () => {
      const scope = nock('http://custom-neobank.test')
        .get(/\/neobank\/autoramps\/ar-1/u)
        .reply(200, {
          id: 'ar-1',
          customer_id: 'cust-1',
          status: 'Authorized',
        });

      const { service } = createService({
        baseUrlOverride: 'http://custom-neobank.test',
      });
      await service.getAutoramp('ar-1');

      expect(scope.isDone()).toBe(true);
    });

    it('throws for an invalid environment', async () => {
      await expect(
        createService({
          environment: 'bogus' as RampsEnvironment,
        }).service.getAutoramp('ar-1'),
      ).rejects.toThrow(/Invalid environment/u);
    });

    it('throws HttpError on non-2xx POST responses', async () => {
      nock(STAGING_BASE)
        .post('/neobank/addresses/pix')
        .query(true)
        .reply(422, { error: 'bad' });

      const { service } = createService();
      await expect(
        service.registerPixAddress({ pix_key: 'k' }),
      ).rejects.toThrow(/failed with status '422'/u);
    });

    it('omits nullish query values when building quote URLs', async () => {
      const scope = nock(STAGING_BASE)
        .get('/neobank/autoramps/quote')
        .query((query) => {
          return (
            query.amount === '10' &&
            query.currency === undefined &&
            query.optional === undefined
          );
        })
        .reply(200, { quote_id: 'q-nullish' });

      const { service } = createService();
      await service.getAutorampQuote({
        amount: '10',
        currency: undefined,
        optional: null,
      });

      expect(scope.isDone()).toBe(true);
    });
  });

  describe('BaseDataService integration', () => {
    const autorampPath = '/neobank/autoramps/ar-1';
    const createPath = '/neobank/autoramps';
    const anyQuery = (): boolean => true;

    it('registers the invalidateQueries action', async () => {
      const { rootMessenger } = createService();

      expect(
        await rootMessenger.call('NeoBankService:invalidateQueries'),
      ).toBeUndefined();
    });

    it('publishes cacheUpdated after reading an autoramp', async () => {
      nock(STAGING_BASE)
        .get(autorampPath)
        .query(anyQuery)
        .reply(200, MOCK_AUTORAMP_RESPONSE);
      const { service, messenger } = createService();
      const publishSpy = vi.spyOn(messenger, 'publish');

      await service.getAutoramp('ar-1');

      expect(publishSpy).toHaveBeenCalledWith(
        'NeoBankService:cacheUpdated',
        expect.objectContaining({ objectType: 'query' }),
      );
    });

    it('publishes cacheUpdated for a mutation without the request body in the key', async () => {
      nock(STAGING_BASE)
        .post('/neobank/addresses/pix')
        .query(anyQuery)
        .reply(200, { id: 'addr-1' });
      const { service, messenger } = createService();
      const publishSpy = vi.spyOn(messenger, 'publish');

      await service.registerPixAddress({ pix_key: 'secret@example.com' });

      const mutations = publishSpy.mock.calls
        .filter(
          ([eventType, payload]) =>
            eventType === 'NeoBankService:cacheUpdated' &&
            (payload as { objectType: string }).objectType === 'mutation',
        )
        .flatMap(
          ([, payload]) =>
            (
              payload as {
                state: {
                  mutations: {
                    mutationKey: unknown;
                  }[];
                } | null;
              }
            ).state?.mutations ?? [],
        );
      expect(mutations.length).toBeGreaterThan(0);
      for (const mutation of mutations) {
        expect(mutation.mutationKey).toStrictEqual([
          'NeoBankService:registerPixAddress',
        ]);
      }
    });

    it('deduplicates concurrent getAutoramp calls', async () => {
      nock(STAGING_BASE)
        .get(autorampPath)
        .query(anyQuery)
        .reply(200, MOCK_AUTORAMP_RESPONSE);
      const secondRequest = nock(STAGING_BASE)
        .get(autorampPath)
        .query(anyQuery)
        .reply(200, MOCK_AUTORAMP_RESPONSE);
      const { service } = createService();

      const [first, second] = await Promise.all([
        service.getAutoramp('ar-1'),
        service.getAutoramp('ar-1'),
      ]);

      expect(first).toStrictEqual(second);
      expect(secondRequest.isDone()).toBe(false);
    });

    it('refetches getAutoramp on every sequential call', async () => {
      nock(STAGING_BASE)
        .get(autorampPath)
        .query(anyQuery)
        .reply(200, { ...MOCK_AUTORAMP_RESPONSE, status: 'Pending' });
      nock(STAGING_BASE)
        .get(autorampPath)
        .query(anyQuery)
        .reply(200, { ...MOCK_AUTORAMP_RESPONSE, status: 'Approved' });
      const { service } = createService();

      const first = await service.getAutoramp('ar-1');
      const second = await service.getAutoramp('ar-1');

      expect(first.status).toBe('Pending');
      expect(second.status).toBe('Approved');
    });

    it('deduplicates concurrent getAutoramps calls for the same customer', async () => {
      nock(STAGING_BASE)
        .get('/neobank/autoramps')
        .query(anyQuery)
        .reply(200, { items: [MOCK_AUTORAMP_RESPONSE] });
      const secondRequest = nock(STAGING_BASE)
        .get('/neobank/autoramps')
        .query(anyQuery)
        .reply(200, { items: [] });
      const { service } = createService();

      const [first, second] = await Promise.all([
        service.getAutoramps({ customerId: 'cust-1' }),
        service.getAutoramps({ customerId: 'cust-1' }),
      ]);

      expect(first).toStrictEqual(second);
      expect(first).toHaveLength(1);
      expect(secondRequest.isDone()).toBe(false);
    });

    it('refetches getAutoramps on every sequential call', async () => {
      nock(STAGING_BASE)
        .get('/neobank/autoramps')
        .query(anyQuery)
        .reply(200, { items: [] });
      nock(STAGING_BASE)
        .get('/neobank/autoramps')
        .query(anyQuery)
        .reply(200, { items: [MOCK_AUTORAMP_RESPONSE] });
      const { service } = createService();

      expect(await service.getAutoramps()).toStrictEqual([]);
      expect(await service.getAutoramps()).toHaveLength(1);
    });

    it('retries only the failed page when following getAutoramps cursors', async () => {
      const firstPage = nock(STAGING_BASE)
        .get('/neobank/autoramps')
        .query((query) => query.cursor === undefined)
        .once()
        .reply(200, { items: [MOCK_AUTORAMP_RESPONSE], cursor: 'page-2' });
      const secondPage = nock(STAGING_BASE)
        .get('/neobank/autoramps')
        .query((query) => query.cursor === 'page-2')
        .reply(503)
        .get('/neobank/autoramps')
        .query((query) => query.cursor === 'page-2')
        .reply(200, { items: [{ ...MOCK_AUTORAMP_RESPONSE, id: 'ar-2' }] });
      const { service } = createService({
        policyOptions: { maxRetries: 1, backoff: new ConstantBackoff(0) },
      });

      expect(await service.getAutoramps()).toMatchObject([
        { id: 'ar-1' },
        { id: 'ar-2' },
      ]);
      expect(firstPage.isDone()).toBe(true);
      expect(secondPage.isDone()).toBe(true);
    });

    it('deduplicates concurrent getPixDepositInstructions calls', async () => {
      const pixResponse = {
        ...MOCK_AUTORAMP_RESPONSE,
        deposit_rails: [
          { type: 'Pix', br_code: '00020126', instruction: 'Pay with PIX' },
        ],
      };
      nock(STAGING_BASE)
        .get(autorampPath)
        .query(anyQuery)
        .reply(200, pixResponse);
      const secondRequest = nock(STAGING_BASE)
        .get(autorampPath)
        .query(anyQuery)
        .reply(200, { ...MOCK_AUTORAMP_RESPONSE, deposit_rails: [] });
      const { service } = createService();

      const results = await Promise.all([
        service.getPixDepositInstructions('ar-1'),
        service.getPixDepositInstructions('ar-1'),
      ]);

      expect(results).toStrictEqual([
        { brCode: '00020126', instruction: 'Pay with PIX' },
        { brCode: '00020126', instruction: 'Pay with PIX' },
      ]);
      expect(secondRequest.isDone()).toBe(false);
    });

    it('refetches listAutorampTransactions on every sequential call', async () => {
      nock(STAGING_BASE)
        .get('/neobank/autoramp-transactions')
        .query(anyQuery)
        .reply(200, [{ id: 'tx-1', status: 'Pending' }]);
      nock(STAGING_BASE)
        .get('/neobank/autoramp-transactions')
        .query(anyQuery)
        .reply(200, [{ id: 'tx-1', status: 'Completed' }]);
      const { service } = createService();

      const first = await service.listAutorampTransactions('ar-1');
      const second = await service.listAutorampTransactions('ar-1');

      expect(first).toMatchObject([{ id: 'tx-1', status: 'Pending' }]);
      expect(second).toMatchObject([{ id: 'tx-1', status: 'Completed' }]);
    });

    it('deduplicates concurrent listAutorampTransactions calls', async () => {
      nock(STAGING_BASE)
        .get('/neobank/autoramp-transactions')
        .query(anyQuery)
        .reply(200, [{ id: 'tx-1', status: 'Pending' }]);
      const secondRequest = nock(STAGING_BASE)
        .get('/neobank/autoramp-transactions')
        .query(anyQuery)
        .reply(200, [{ id: 'tx-1', status: 'Completed' }]);
      const { service } = createService();

      const [first, second] = await Promise.all([
        service.listAutorampTransactions('ar-1'),
        service.listAutorampTransactions('ar-1'),
      ]);

      expect(first).toStrictEqual(second);
      expect(secondRequest.isDone()).toBe(false);
    });

    it('sends createAutoramp exactly once on a 5xx response', async () => {
      nock(STAGING_BASE).post(createPath).query(anyQuery).reply(503);
      const retry = nock(STAGING_BASE)
        .post(createPath)
        .query(anyQuery)
        .reply(200, MOCK_AUTORAMP_RESPONSE);
      const { service } = createService({
        policyOptions: { maxRetries: 3, backoff: new ConstantBackoff(0) },
      });

      await expect(service.createAutoramp({ quote: 'q' })).rejects.toThrow(
        /failed with status '503'/u,
      );
      expect(retry.isDone()).toBe(false);
    });

    it('sends attachAutorampQuote exactly once on a 5xx response', async () => {
      const quotesPath = '/neobank/autoramps/ar-1/quotes';
      nock(STAGING_BASE).post(quotesPath).query(anyQuery).reply(503);
      const retry = nock(STAGING_BASE)
        .post(quotesPath)
        .query(anyQuery)
        .reply(200, { quote_id: 'q' });
      const { service } = createService({
        policyOptions: { maxRetries: 3, backoff: new ConstantBackoff(0) },
      });

      await expect(
        service.attachAutorampQuote('ar-1', { signed_quote: 's' }),
      ).rejects.toThrow(/failed with status '503'/u);
      expect(retry.isDone()).toBe(false);
    });

    it('rejects a malformed autoramp response without retrying', async () => {
      nock(STAGING_BASE).get(autorampPath).query(anyQuery).reply(200, {});
      const retry = nock(STAGING_BASE)
        .get(autorampPath)
        .query(anyQuery)
        .reply(200, MOCK_AUTORAMP_RESPONSE);
      const { service } = createService({
        policyOptions: { maxRetries: 3, backoff: new ConstantBackoff(0) },
      });

      await expect(service.getAutoramp('ar-1')).rejects.toThrow(
        /Query function for "NeoBankService:getAutoramp" returned an unexpected response/u,
      );
      expect(retry.isDone()).toBe(false);

      expect(await service.getAutoramp('ar-1')).toMatchObject({ id: 'ar-1' });
    });

    it('rejects a malformed transaction list without retrying', async () => {
      nock(STAGING_BASE)
        .get('/neobank/autoramp-transactions')
        .query(anyQuery)
        .reply(200, { transactions: [] });
      const retry = nock(STAGING_BASE)
        .get('/neobank/autoramp-transactions')
        .query(anyQuery)
        .reply(200, []);
      const { service } = createService({
        policyOptions: { maxRetries: 3, backoff: new ConstantBackoff(0) },
      });

      await expect(service.listAutorampTransactions('ar-1')).rejects.toThrow(
        /Query function for "NeoBankService:listAutorampTransactions" returned an unexpected response/u,
      );
      expect(retry.isDone()).toBe(false);
    });

    it('does not retry a 4xx read', async () => {
      nock(STAGING_BASE).get(autorampPath).query(anyQuery).reply(403);
      const retry = nock(STAGING_BASE)
        .get(autorampPath)
        .query(anyQuery)
        .reply(200, MOCK_AUTORAMP_RESPONSE);
      const { service } = createService({
        policyOptions: { maxRetries: 3, backoff: new ConstantBackoff(0) },
      });

      await expect(service.getAutoramp('ar-1')).rejects.toThrow(
        /failed with status '403'/u,
      );
      expect(retry.isDone()).toBe(false);
    });
  });
});
