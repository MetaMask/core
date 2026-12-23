import { describe, expect, it } from 'vitest';

import type {
  ApplyAutorampRemoteStatusResult,
  AutorampAccount,
  AutorampDepositRailReadiness,
  AutorampDestination,
  AutorampRemoteSnapshot,
} from './autorampAccount.js';
import {
  AutorampDestinationConflictError,
  AutorampStatus,
  applyAutorampRemoteStatus,
  autorampRouteMatches,
  buildAutorampRequest,
  buildBrazilAutorampRequest,
  buildBrazilMusdAutorampRequest,
  buildMusdAutorampRequest,
  createAutorampAccount,
  getAutorampDepositRailReadiness,
  getDefaultAutorampDestination,
  getMusdAutorampDepositRailReadiness,
  isAutorampDestinationAvailable,
  isTerminalAutorampStatus,
  isTokenUnavailableInJurisdictionError,
  markAutorampNotified,
  normalizeAutorampStatus,
  readAutorampDestination,
  readAutorampSourceCurrency,
} from './autorampAccount.js';
import type {
  NeoBankAbilityStatus,
  NeoBankCustomerAbilities,
} from './NeoBankService.js';

const cryptoOn = (
  flows: NeoBankCustomerAbilities['currencies'][number]['flows'],
  token = 'mUSD',
  blockchain = 'Monad',
): NeoBankCustomerAbilities['currencies'][number] => ({
  currency: { type: 'Crypto', token, blockchain },
  flows,
  counterparts: [],
});

const abilitiesWith = (
  fiatDeposit: Record<string, Record<string, NeoBankAbilityStatus>>,
  currencies: NeoBankCustomerAbilities['currencies'] = [
    cryptoOn(['Onramp', 'Offramp', 'Swap']),
  ],
): NeoBankCustomerAbilities => ({
  fiat_deposit: fiatDeposit,
  fiat_payout: {},
  currencies,
  blocking_abilities: {},
});

describe('autorampAccount', () => {
  describe('isAutorampDestinationAvailable', () => {
    const destination: AutorampDestination = {
      token: 'USDC',
      blockchain: 'Monad',
    };

    it('is true when the destination allows Onramp, ignoring case', () => {
      expect(
        isAutorampDestinationAvailable(
          abilitiesWith({}, [
            cryptoOn(['Onramp'], 'usdc', 'monad'),
            cryptoOn(['Offramp', 'Swap']),
          ]),
          destination,
        ),
      ).toBe(true);
    });

    it.each([
      ['the destination is missing', [cryptoOn(['Onramp'])]],
      [
        'the destination is only on another chain',
        [cryptoOn(['Onramp'], 'USDC', 'Ethereum')],
      ],
      ['the destination lacks Onramp', [cryptoOn(['Offramp', 'Swap'])]],
      ['the list is empty', []],
    ])('is false when %s', (_case, currencies) => {
      expect(
        isAutorampDestinationAvailable(
          abilitiesWith({}, currencies),
          destination,
        ),
      ).toBe(false);
    });

    it('fails open when currencies is missing', () => {
      const { currencies: _omitted, ...abilities } = abilitiesWith({});
      expect(
        isAutorampDestinationAvailable(
          abilities as NeoBankCustomerAbilities,
          destination,
        ),
      ).toBe(true);
    });
  });

  describe('getAutorampDepositRailReadiness destination check', () => {
    const activeBrl = {
      brl: { pix: 'Active', pix_thirdparty: 'Active' },
    } as const;
    const readiness = (
      currencies: NeoBankCustomerAbilities['currencies'],
    ): AutorampDepositRailReadiness =>
      getAutorampDepositRailReadiness(
        abilitiesWith(activeBrl, currencies),
        'BRL',
      );

    it('is active when mUSD on Monad allows Onramp, ignoring case', () => {
      expect(readiness([cryptoOn(['Onramp'], 'MUSD', 'monad')])).toBe('active');
    });

    it.each([
      ['mUSD on Monad is missing', [cryptoOn(['Onramp'], 'USDC')]],
      [
        'mUSD is only on another chain',
        [cryptoOn(['Onramp'], 'mUSD', 'Ethereum')],
      ],
      ['mUSD on Monad lacks Onramp', [cryptoOn(['Offramp', 'Swap'])]],
      ['the list is empty', []],
    ])(
      'is unavailable when %s and every rail is Active',
      (_case, currencies) => {
        expect(readiness(currencies)).toBe('unavailable');
      },
    );

    it.each([
      ['pending', { pix: 'Active', pix_thirdparty: 'Pending' }],
      ['pending', { pix: 'Active' }],
      ['blocked', { pix: 'Active', pix_thirdparty: 'Blocked' }],
    ] as const)(
      'keeps the rail state %s while rails are not all Active, even without the destination',
      (expected, brlRails) => {
        expect(
          getAutorampDepositRailReadiness(
            abilitiesWith({ brl: brlRails }, []),
            'BRL',
          ),
        ).toBe(expected);
      },
    );

    it('is unavailable for a fiat with no required rails when mUSD is missing', () => {
      expect(
        getAutorampDepositRailReadiness(abilitiesWith({}, []), 'GBP'),
      ).toBe('unavailable');
    });

    it('fails open to the rail check when currencies is missing', () => {
      const { currencies: _omitted, ...abilities } = abilitiesWith(activeBrl);
      expect(
        getAutorampDepositRailReadiness(
          abilities as NeoBankCustomerAbilities,
          'BRL',
        ),
      ).toBe('active');
    });
  });

  describe('isTokenUnavailableInJurisdictionError', () => {
    it('matches the proxy code in the error message', () => {
      expect(
        isTokenUnavailableInJurisdictionError(
          new Error(
            `Fetching '/neobank/autoramps' failed with status '400' - {"statusCode":400,"code":"token_unavailable_in_jurisdiction"}`,
          ),
        ),
      ).toBe(true);
    });

    it("matches MoonPay's text when the proxy forwards it as is", () => {
      expect(
        isTokenUnavailableInJurisdictionError(
          new Error(
            `Fetching '/neobank/autoramps' failed with status '400' - "This token is not available in the jurisdiction"`,
          ),
        ),
      ).toBe(true);
    });

    it.each([
      new Error("Fetching '/neobank/autoramps' failed with status '400'"),
      new Error(
        "Fetching '/neobank/autoramps' failed with status '400' - \"This token is not supported\"",
      ),
      'token_unavailable_in_jurisdiction',
      undefined,
    ])('is false for %p', (error) => {
      expect(isTokenUnavailableInJurisdictionError(error)).toBe(false);
    });
  });

  describe('getAutorampDepositRailReadiness', () => {
    it.each([
      ['BRL', { pix: 'Active', pix_thirdparty: 'Active' }],
      ['USD', { ach: 'Active', ach_thirdparty: 'Active' }],
      ['usd', { ach: 'Active', ach_thirdparty: 'Active' }],
      ['GBP', {}],
    ] as const)('is active when every %s rail is Active', (code, rails) => {
      expect(
        getAutorampDepositRailReadiness(
          abilitiesWith({ [code.toLowerCase()]: rails }),
          code,
        ),
      ).toBe('active');
    });

    it('is active for EUR when sepa and USDC on Monad allow Onramp', () => {
      expect(
        getAutorampDepositRailReadiness(
          abilitiesWith({ eur: { sepa: 'Active' } }, [
            cryptoOn(['Onramp'], 'USDC'),
          ]),
          'EUR',
        ),
      ).toBe('active');
    });

    it('is unavailable for EUR when only mUSD is available', () => {
      expect(
        getAutorampDepositRailReadiness(
          abilitiesWith({ eur: { sepa: 'Active' } }),
          'EUR',
        ),
      ).toBe('unavailable');
    });

    it('uses an explicit destination over the fiat default', () => {
      expect(
        getAutorampDepositRailReadiness(
          abilitiesWith({ eur: { sepa: 'Active' } }),
          'EUR',
          { token: 'mUSD', blockchain: 'Monad' },
        ),
      ).toBe('active');
      expect(
        getAutorampDepositRailReadiness(
          abilitiesWith({ eur: { sepa: 'Active' } }, [
            cryptoOn(['Onramp'], 'USDC'),
          ]),
          'EUR',
          { token: 'mUSD', blockchain: 'Monad' },
        ),
      ).toBe('unavailable');
    });

    it.each([
      ['BRL', { pix: 'Active', pix_thirdparty: 'Pending' }],
      ['BRL', { pix: 'Active' }],
      ['USD', { ach: 'Maintenance', ach_thirdparty: 'Active' }],
      ['USD', {}],
      ['EUR', { sepa: 'Pending' }],
      ['EUR', {}],
    ] as const)(
      'is pending when a %s rail is not Active yet (%j)',
      (code, rails) => {
        expect(
          getMusdAutorampDepositRailReadiness(
            abilitiesWith({ [code.toLowerCase()]: rails }),
            code,
          ),
        ).toBe('pending');
      },
    );

    it('is pending when the fiat is missing from the abilities', () => {
      expect(getAutorampDepositRailReadiness(abilitiesWith({}), 'BRL')).toBe(
        'pending',
      );
    });

    it.each(['Unavailable', 'Blocked'] as const)(
      'is blocked when a rail is %s, even if another is pending',
      (status) => {
        expect(
          getAutorampDepositRailReadiness(
            abilitiesWith({ usd: { ach: 'Pending', ach_thirdparty: status } }),
            'USD',
          ),
        ).toBe('blocked');
      },
    );

    it.each(['Unavailable', 'Blocked'] as const)(
      'is blocked when the EUR sepa rail is %s',
      (status) => {
        expect(
          getAutorampDepositRailReadiness(
            abilitiesWith({ eur: { sepa: status } }),
            'EUR',
          ),
        ).toBe('blocked');
      },
    );

    it('is active for EUR while sepa_thirdparty is unavailable', () => {
      expect(
        getAutorampDepositRailReadiness(
          abilitiesWith(
            { eur: { sepa: 'Active', sepa_thirdparty: 'Unavailable' } },
            [cryptoOn(['Onramp'], 'USDC')],
          ),
          'EUR',
        ),
      ).toBe('active');
    });

    it('is active for a fiat with no required rails', () => {
      expect(getAutorampDepositRailReadiness(abilitiesWith({}), 'GBP')).toBe(
        'active',
      );
    });
  });

  describe('getMusdAutorampDepositRailReadiness (deprecated)', () => {
    it('keeps checking mUSD for EUR instead of the USDC default', () => {
      expect(
        getMusdAutorampDepositRailReadiness(
          abilitiesWith({ eur: { sepa: 'Active' } }),
          'EUR',
        ),
      ).toBe('active');
      expect(
        getMusdAutorampDepositRailReadiness(
          abilitiesWith({ eur: { sepa: 'Active' } }, [
            cryptoOn(['Onramp'], 'USDC'),
          ]),
          'EUR',
        ),
      ).toBe('unavailable');
    });
  });

  describe('getDefaultAutorampDestination', () => {
    it.each([
      ['EUR', { token: 'USDC', blockchain: 'Monad' }],
      ['eur', { token: 'USDC', blockchain: 'Monad' }],
      ['BRL', { token: 'mUSD', blockchain: 'Monad' }],
      ['USD', { token: 'mUSD', blockchain: 'Monad' }],
      ['GBP', { token: 'mUSD', blockchain: 'Monad' }],
    ] as const)('maps %s to %j', (sourceCurrencyCode, destination) => {
      expect(getDefaultAutorampDestination(sourceCurrencyCode)).toStrictEqual(
        destination,
      );
    });
  });

  describe('buildAutorampRequest', () => {
    it('builds a standing EUR to USDC autoramp on Monad by default', () => {
      expect(buildAutorampRequest('0xabc', 'EUR')).toMatchInlineSnapshot(`
        {
          "destination_currency": {
            "blockchain": "Monad",
            "token": "USDC",
            "type": "Crypto",
          },
          "recipient_account": {
            "address": "0xabc",
            "chain": "Monad",
            "type": "Crypto",
          },
          "source_currencies": [
            {
              "code": "EUR",
              "type": "Fiat",
            },
          ],
        }
      `);
    });

    it.each(['BRL', 'USD'] as const)(
      'keeps %s on mUSD on Monad by default',
      (sourceCurrencyCode) => {
        expect(buildAutorampRequest('0xabc', sourceCurrencyCode)).toStrictEqual(
          buildMusdAutorampRequest('0xabc', sourceCurrencyCode),
        );
      },
    );

    it('uses an explicit destination over the fiat default', () => {
      expect(
        buildAutorampRequest('0xabc', 'EUR', {
          token: 'mUSD',
          blockchain: 'Monad',
        }),
      ).toStrictEqual(buildMusdAutorampRequest('0xabc', 'EUR'));
    });

    it.each(['BRL', 'USD', 'EUR'] as const)(
      'leaves source_is_third_party to the proxy for %s creates',
      (sourceCurrencyCode) => {
        expect(
          buildAutorampRequest('0xabc', sourceCurrencyCode),
        ).not.toHaveProperty('source_is_third_party');
      },
    );
  });

  describe('buildMusdAutorampRequest (deprecated)', () => {
    it('builds a standing USD to mUSD autoramp on Monad', () => {
      expect(buildMusdAutorampRequest('0xabc', 'USD')).toMatchInlineSnapshot(`
        {
          "destination_currency": {
            "blockchain": "Monad",
            "token": "mUSD",
            "type": "Crypto",
          },
          "recipient_account": {
            "address": "0xabc",
            "chain": "Monad",
            "type": "Crypto",
          },
          "source_currencies": [
            {
              "code": "USD",
              "type": "Fiat",
            },
          ],
        }
      `);
    });

    it('keeps EUR on mUSD instead of following the fiat default', () => {
      expect(buildMusdAutorampRequest('0xabc', 'EUR')).toStrictEqual(
        buildAutorampRequest('0xabc', 'EUR', {
          token: 'mUSD',
          blockchain: 'Monad',
        }),
      );
    });
  });

  describe('buildBrazilAutorampRequest', () => {
    it('builds a standing BRL to mUSD autoramp on Monad', () => {
      expect(buildBrazilAutorampRequest('0xabc')).toMatchInlineSnapshot(`
        {
          "destination_currency": {
            "blockchain": "Monad",
            "token": "mUSD",
            "type": "Crypto",
          },
          "recipient_account": {
            "address": "0xabc",
            "chain": "Monad",
            "type": "Crypto",
          },
          "source_currencies": [
            {
              "code": "BRL",
              "type": "Fiat",
            },
          ],
        }
      `);
    });

    it('matches the generalized builder for BRL', () => {
      expect(buildBrazilAutorampRequest('0xabc')).toStrictEqual(
        buildAutorampRequest('0xabc', 'BRL'),
      );
    });
  });

  describe('buildBrazilMusdAutorampRequest (deprecated)', () => {
    it('matches buildBrazilAutorampRequest', () => {
      expect(buildBrazilMusdAutorampRequest('0xabc')).toStrictEqual(
        buildBrazilAutorampRequest('0xabc'),
      );
    });
  });

  describe('readAutorampSourceCurrency', () => {
    it('reads the first Fiat entry, trimmed and uppercased', () => {
      expect(
        readAutorampSourceCurrency([
          { type: 'Crypto', code: 'USDC' },
          null,
          'BRL',
          { type: 'Fiat', code: ' eur ' },
          { type: 'Fiat', code: 'USD' },
        ]),
      ).toBe('EUR');
    });

    it.each([
      ['the value is missing', undefined],
      ['the value is not an array', { type: 'Fiat', code: 'EUR' }],
      ['there is no Fiat entry', [{ type: 'Crypto', code: 'USDC' }]],
      ['the Fiat code is blank', [{ type: 'Fiat', code: '  ' }]],
      ['the Fiat code is not a string', [{ type: 'Fiat', code: 7 }]],
    ])('is undefined when %s', (_case, sourceCurrencies) => {
      expect(readAutorampSourceCurrency(sourceCurrencies)).toBeUndefined();
    });
  });

  describe('readAutorampDestination', () => {
    it('reads the token and chain, trimmed and case preserved', () => {
      expect(
        readAutorampDestination({
          type: 'Crypto',
          token: ' USDC ',
          blockchain: ' Monad ',
        }),
      ).toStrictEqual({ token: 'USDC', blockchain: 'Monad' });
      expect(
        readAutorampDestination({ token: 'mUSD', blockchain: 'monad' }),
      ).toStrictEqual({ token: 'mUSD', blockchain: 'monad' });
    });

    it.each([
      ['the value is missing', undefined],
      ['the value is not an object', 'USDC'],
      ['the token is missing', { blockchain: 'Monad' }],
      ['the token is blank', { token: ' ', blockchain: 'Monad' }],
      ['the blockchain is missing', { token: 'USDC' }],
      ['the blockchain is not a string', { token: 'USDC', blockchain: 1 }],
    ])('is undefined when %s', (_case, destinationCurrency) => {
      expect(readAutorampDestination(destinationCurrency)).toBeUndefined();
    });
  });

  describe('autorampRouteMatches', () => {
    const route = (
      sourceCurrency?: string,
      destination?: AutorampDestination,
    ): Pick<AutorampAccount, 'sourceCurrency' | 'destination'> => ({
      sourceCurrency,
      destination,
    });
    const usdc = { token: 'USDC', blockchain: 'Monad' };
    const musd = { token: 'mUSD', blockchain: 'Monad' };

    it.each([
      ['both fixtures are known and equal', 'EUR', usdc, 'EUR', usdc, true],
      ['the fiats differ', 'EUR', usdc, 'BRL', usdc, false],
      ['the tokens differ', 'EUR', usdc, 'EUR', musd, false],
      [
        'the chains differ',
        'EUR',
        usdc,
        'EUR',
        { token: 'USDC', blockchain: 'Ethereum' },
        false,
      ],
      [
        'only the stored fixture is known',
        'EUR',
        usdc,
        undefined,
        undefined,
        true,
      ],
      [
        'only the requested fixture is known',
        undefined,
        undefined,
        'EUR',
        usdc,
        true,
      ],
    ] as const)(
      'is %s: %j',
      (
        _case,
        storedFiat,
        storedDestination,
        requestedFiat,
        requestedDestination,
        expected,
      ) => {
        expect(
          autorampRouteMatches(
            route(storedFiat, storedDestination),
            route(requestedFiat, requestedDestination),
          ),
        ).toBe(expected);
      },
    );

    it('ignores case and surrounding whitespace', () => {
      expect(
        autorampRouteMatches(
          route(' eur ', { token: ' usdc ', blockchain: ' monad ' }),
          route('EUR', { token: 'USDC', blockchain: 'MONAD' }),
        ),
      ).toBe(true);
    });

    it('takes the stored fiat from depositRailsSummary when sourceCurrency is absent', () => {
      const stored = {
        depositRailsSummary: { currency: 'EUR', ready: true },
      };
      expect(autorampRouteMatches(stored, route('eur'))).toBe(true);
      expect(autorampRouteMatches(stored, route('USD'))).toBe(false);
    });

    it('prefers stored sourceCurrency over depositRailsSummary', () => {
      const stored = {
        sourceCurrency: 'USD',
        depositRailsSummary: { currency: 'EUR', ready: true },
      };
      expect(autorampRouteMatches(stored, route('USD'))).toBe(true);
      expect(autorampRouteMatches(stored, route('EUR'))).toBe(false);
    });
  });

  describe('AutorampDestinationConflictError', () => {
    const error = new AutorampDestinationConflictError({
      existingAutorampId: 'ar-existing',
      existing: {
        sourceCurrency: 'EUR',
        destination: { token: 'mUSD', blockchain: 'Monad' },
      },
      requested: {
        sourceCurrency: 'EUR',
        destination: { token: 'USDC', blockchain: 'Monad' },
      },
    });

    it('names the fiat, both destinations and the stored id', () => {
      expect(error.name).toBe('AutorampDestinationConflictError');
      expect(error.message).toContain('ar-existing');
      expect(error.message).toContain('EUR');
      expect(error.message).toContain('mUSD on Monad');
      expect(error.message).toContain('USDC on Monad');
    });

    it('carries the stored id and both routes', () => {
      expect(error.existingAutorampId).toBe('ar-existing');
      expect(error.existing).toStrictEqual({
        sourceCurrency: 'EUR',
        destination: { token: 'mUSD', blockchain: 'Monad' },
      });
      expect(error.requested).toStrictEqual({
        sourceCurrency: 'EUR',
        destination: { token: 'USDC', blockchain: 'Monad' },
      });
    });

    it('describes an unknown side without naming a destination', () => {
      const unknown = new AutorampDestinationConflictError({
        existingAutorampId: 'ar-existing',
        existing: {},
        requested: { sourceCurrency: 'EUR' },
      });
      expect(unknown.message).toContain('an unknown destination');
      expect(unknown.message).toContain('ar-existing');
    });
  });

  describe('normalizeAutorampStatus', () => {
    it('returns known statuses as-is', () => {
      expect(normalizeAutorampStatus(AutorampStatus.Approved)).toBe(
        AutorampStatus.Approved,
      );
      expect(normalizeAutorampStatus('DepositAccountAdded')).toBe(
        AutorampStatus.DepositAccountAdded,
      );
    });

    it('falls back to Created for unknown values', () => {
      expect(normalizeAutorampStatus('Nope')).toBe(AutorampStatus.Created);
    });
  });

  describe('isTerminalAutorampStatus', () => {
    it('identifies terminal statuses', () => {
      expect(isTerminalAutorampStatus(AutorampStatus.Rejected)).toBe(true);
      expect(isTerminalAutorampStatus(AutorampStatus.Cancelled)).toBe(true);
      expect(isTerminalAutorampStatus(AutorampStatus.Approved)).toBe(false);
      expect(isTerminalAutorampStatus(AutorampStatus.Authorized)).toBe(false);
    });
  });

  describe('createAutorampAccount', () => {
    it('defaults status to Authorized and mirrors lastSeenStatus', () => {
      const account = createAutorampAccount({
        id: 'ar-1',
        customerId: 'cust-1',
        walletAddress: '0xabc',
        updatedAt: 1000,
      });

      expect(account).toStrictEqual({
        id: 'ar-1',
        customerId: 'cust-1',
        walletAddress: '0xabc',
        status: AutorampStatus.Authorized,
        lastSeenStatus: AutorampStatus.Authorized,
        updatedAt: 1000,
        depositRailsSummary: undefined,
      });
    });

    it('stores the route when given, and leaves it off the account otherwise', () => {
      const account = createAutorampAccount({
        id: 'ar-1',
        customerId: 'cust-1',
        walletAddress: '0xabc',
        sourceCurrency: ' EUR ',
        destination: { token: ' USDC ', blockchain: ' Monad ' },
      });

      expect(account.sourceCurrency).toBe('EUR');
      expect(account.destination).toStrictEqual({
        token: 'USDC',
        blockchain: 'Monad',
      });
      expect(
        createAutorampAccount({
          id: 'ar-2',
          customerId: 'c',
          walletAddress: 'w',
        }),
      ).not.toHaveProperty('sourceCurrency');
      expect(
        createAutorampAccount({
          id: 'ar-3',
          customerId: 'c',
          walletAddress: 'w',
        }),
      ).not.toHaveProperty('destination');
    });

    it('drops a blank route rather than storing an empty one', () => {
      const account = createAutorampAccount({
        id: 'ar-1',
        customerId: 'cust-1',
        walletAddress: '0xabc',
        sourceCurrency: '  ',
        destination: { token: ' ', blockchain: '' },
      });

      expect(account).not.toHaveProperty('sourceCurrency');
      expect(account).not.toHaveProperty('destination');
    });
  });

  describe('applyAutorampRemoteStatus', () => {
    const baseLocal: AutorampAccount = createAutorampAccount({
      id: 'ar-1',
      customerId: 'cust-1',
      walletAddress: '0xabc',
      status: AutorampStatus.Authorized,
      updatedAt: 1,
    });

    it('creates a local account without notify when local is null', () => {
      const remote: AutorampRemoteSnapshot = {
        id: 'ar-1',
        customerId: 'cust-1',
        walletAddress: '0xabc',
        status: AutorampStatus.Approved,
        depositRailsSummary: { ready: true, currency: 'EUR' },
      };

      const result = applyAutorampRemoteStatus(null, remote);

      expect(result.statusChanged).toBe(false);
      expect(result.shouldNotify).toBe(false);
      expect(result.account.status).toBe(AutorampStatus.Approved);
      expect(result.account.depositRailsSummary).toStrictEqual({
        ready: true,
        currency: 'EUR',
      });
    });

    it('defaults missing identity on first upsert', () => {
      const result = applyAutorampRemoteStatus(null, {
        id: 'ar-1',
        status: AutorampStatus.Authorized,
      });
      expect(result.account.customerId).toBe('');
      expect(result.account.walletAddress).toBe('');
    });

    it('detects Approved transition and requests notify once', () => {
      const remote: AutorampRemoteSnapshot = {
        id: 'ar-1',
        customerId: 'cust-1',
        status: AutorampStatus.Approved,
        depositRailsSummary: { ready: true },
      };

      const result = applyAutorampRemoteStatus(baseLocal, remote);

      expect(result).toMatchObject({
        previousStatus: AutorampStatus.Authorized,
        statusChanged: true,
        shouldNotify: true,
      } satisfies Partial<ApplyAutorampRemoteStatusResult>);
      expect(result.account.status).toBe(AutorampStatus.Approved);
      expect(result.account.lastSeenStatus).toBe(AutorampStatus.Authorized);
    });

    it('does not notify again when already notified for that status', () => {
      const local = markAutorampNotified({
        ...baseLocal,
        status: AutorampStatus.Approved,
        lastSeenStatus: AutorampStatus.Authorized,
        notifiedForStatus: AutorampStatus.Approved,
      });

      const result = applyAutorampRemoteStatus(local, {
        id: 'ar-1',
        customerId: 'cust-1',
        status: AutorampStatus.Approved,
      });

      expect(result.statusChanged).toBe(false);
      expect(result.shouldNotify).toBe(false);
    });

    it('does not notify for non-notable transitions', () => {
      const result = applyAutorampRemoteStatus(baseLocal, {
        id: 'ar-1',
        customerId: 'cust-1',
        status: AutorampStatus.DepositAccountAdded,
      });

      expect(result.statusChanged).toBe(true);
      expect(result.shouldNotify).toBe(false);
    });

    it('keeps a stored deposit currency when a later snapshot omits it', () => {
      const local = {
        ...baseLocal,
        depositRailsSummary: { ready: true, currency: 'BRL' },
      };

      const kept = applyAutorampRemoteStatus(local, {
        id: 'ar-1',
        customerId: 'cust-1',
        status: AutorampStatus.Approved,
        depositRailsSummary: { ready: true },
      });
      expect(kept.account.depositRailsSummary).toStrictEqual({
        ready: true,
        currency: 'BRL',
      });

      const replaced = applyAutorampRemoteStatus(local, {
        id: 'ar-1',
        customerId: 'cust-1',
        status: AutorampStatus.Approved,
        depositRailsSummary: { ready: true, currency: 'USD' },
      });
      expect(replaced.account.depositRailsSummary).toStrictEqual({
        ready: true,
        currency: 'USD',
      });
    });

    it('keeps local identity when remote omits or blanks customerId and walletAddress', () => {
      const omitted = applyAutorampRemoteStatus(baseLocal, {
        id: 'ar-1',
        status: AutorampStatus.Approved,
      });
      expect(omitted.account.customerId).toBe('cust-1');
      expect(omitted.account.walletAddress).toBe('0xabc');

      const blank = applyAutorampRemoteStatus(baseLocal, {
        id: 'ar-1',
        customerId: '',
        walletAddress: '',
        status: AutorampStatus.Approved,
      });
      expect(blank.account.customerId).toBe('cust-1');
      expect(blank.account.walletAddress).toBe('0xabc');
    });

    it('takes the route from the first remote snapshot', () => {
      const result = applyAutorampRemoteStatus(null, {
        id: 'ar-1',
        status: AutorampStatus.Approved,
        sourceCurrency: 'EUR',
        destination: { token: 'USDC', blockchain: 'Monad' },
      });

      expect(result.account.sourceCurrency).toBe('EUR');
      expect(result.account.destination).toStrictEqual({
        token: 'USDC',
        blockchain: 'Monad',
      });
    });

    it('keeps a stored route when a later snapshot omits or blanks it', () => {
      const local = {
        ...baseLocal,
        sourceCurrency: 'EUR',
        destination: { token: 'USDC', blockchain: 'Monad' },
      };

      const omitted = applyAutorampRemoteStatus(local, {
        id: 'ar-1',
        customerId: 'cust-1',
        status: AutorampStatus.Approved,
      });
      expect(omitted.account.sourceCurrency).toBe('EUR');
      expect(omitted.account.destination).toStrictEqual({
        token: 'USDC',
        blockchain: 'Monad',
      });

      const blank = applyAutorampRemoteStatus(local, {
        id: 'ar-1',
        customerId: 'cust-1',
        status: AutorampStatus.Approved,
        sourceCurrency: '',
        destination: { token: '', blockchain: '' },
      });
      expect(blank.account.sourceCurrency).toBe('EUR');
      expect(blank.account.destination).toStrictEqual({
        token: 'USDC',
        blockchain: 'Monad',
      });
    });

    it('replaces a stored route when the remote supplies one', () => {
      const local = {
        ...baseLocal,
        sourceCurrency: 'EUR',
        destination: { token: 'USDC', blockchain: 'Monad' },
      };

      const result = applyAutorampRemoteStatus(local, {
        id: 'ar-1',
        customerId: 'cust-1',
        status: AutorampStatus.Approved,
        sourceCurrency: 'USD',
        destination: { token: 'mUSD', blockchain: 'Monad' },
      });

      expect(result.account.sourceCurrency).toBe('USD');
      expect(result.account.destination).toStrictEqual({
        token: 'mUSD',
        blockchain: 'Monad',
      });
    });

    it('notifies for Rejected', () => {
      const result = applyAutorampRemoteStatus(baseLocal, {
        id: 'ar-1',
        customerId: 'cust-1',
        status: AutorampStatus.Rejected,
      });

      expect(result.shouldNotify).toBe(true);
    });
  });

  describe('markAutorampNotified', () => {
    it('sets notifiedForStatus to current status', () => {
      const account = createAutorampAccount({
        id: 'ar-1',
        customerId: 'cust-1',
        walletAddress: '0xabc',
        status: AutorampStatus.Approved,
      });

      expect(markAutorampNotified(account).notifiedForStatus).toBe(
        AutorampStatus.Approved,
      );
    });
  });
});
