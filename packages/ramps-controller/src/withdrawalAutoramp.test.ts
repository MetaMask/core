import { describe, expect, it } from 'vitest';

import type {
  NeoBankAbilityStatus,
  NeoBankCustomerAbilities,
  NeoBankFiatAddress,
  NeoBankPixAddress,
  NeoBankWithdrawalAutorampResponse,
} from './NeoBankService.js';
import {
  buildWithdrawalAutorampRequest,
  getWithdrawalPayoutReadiness,
  readPixWithdrawalRecipient,
  readUsBankWithdrawalRecipient,
  readWithdrawalAccounts,
  readWithdrawalAutoramps,
} from './withdrawalAutoramp.js';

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
  fiatPayout: Record<string, Record<string, NeoBankAbilityStatus>>,
  currencies: NeoBankCustomerAbilities['currencies'] = [
    cryptoOn(['Onramp', 'Offramp', 'Swap']),
  ],
): NeoBankCustomerAbilities => ({
  fiat_deposit: {},
  fiat_payout: fiatPayout,
  currencies,
  blocking_abilities: {},
});

const usBankAccount: NeoBankFiatAddress = {
  id: 'fa-1',
  status: 'Registered',
  currency: 'USD',
  bank_account_identifier: {
    type: 'ACH',
    routing_number: '111000025',
    account_number: '0001112223',
  },
};

const pixAddress: NeoBankPixAddress = {
  id: 'pix-1',
  status: 'Registered',
  label: 'Mom',
  recipient: {
    account: { type: 'EMAIL', key: 'someone@example.com' },
    recipient: { type: 'Individual', given_name: 'Ana', family_name: 'Silva' },
  },
};

const usdWithdrawalAutoramp: NeoBankWithdrawalAutorampResponse = {
  id: 'ar-usd',
  status: 'Approved',
  kind: 'Offramp',
  destination_currency: { type: 'Fiat', code: 'USD' },
  deposit_rails: [{ type: 'Crypto', chain: 'Monad', address: '0xdeposit' }],
  recipient: {
    type: 'BankAccount',
    account_identifier: {
      type: 'ACH',
      routing_number: '111000025',
      account_number: '0001112223',
    },
  },
};

const brlWithdrawalAutoramp: NeoBankWithdrawalAutorampResponse = {
  id: 'ar-brl',
  status: 'Created',
  kind: 'Offramp',
  destination_currency: { type: 'Fiat', code: 'BRL' },
  recipient: {
    type: 'Pix',
    account: { type: 'EMAIL', key: 'someone@example.com' },
  },
};

describe('withdrawalAutoramp', () => {
  describe('readUsBankWithdrawalRecipient', () => {
    it('reads the ACH numbers of a saved bank account', () => {
      expect(readUsBankWithdrawalRecipient(usBankAccount)).toStrictEqual({
        currency: 'USD',
        routingNumber: '111000025',
        accountNumber: '0001112223',
      });
    });

    it('reads an identifier type in any case', () => {
      expect(
        readUsBankWithdrawalRecipient({
          ...usBankAccount,
          bank_account_identifier: {
            type: 'ach',
            routing_number: '111000025',
            account_number: '0001112223',
          },
        }),
      ).toMatchObject({ currency: 'USD' });
    });

    it.each([
      ['has no identifier', { bank_account_identifier: undefined }],
      [
        'is not ACH',
        {
          bank_account_identifier: {
            type: 'Wire',
            routing_number: '111000025',
            account_number: '0001112223',
          },
        },
      ],
      [
        'has no account number',
        {
          bank_account_identifier: {
            type: 'ACH',
            routing_number: '111000025',
            account_number: '',
          },
        },
      ],
      [
        'has no routing number',
        {
          bank_account_identifier: {
            type: 'ACH',
            account_number: '0001112223',
          },
        },
      ],
      ['is not in USD', { currency: 'EUR' }],
    ])('is undefined when the account %s', (_case, override) => {
      expect(
        readUsBankWithdrawalRecipient({ ...usBankAccount, ...override }),
      ).toBeUndefined();
    });
  });

  describe('readPixWithdrawalRecipient', () => {
    it('reads the id of a saved Pix key', () => {
      expect(
        readPixWithdrawalRecipient({ id: 'pix-1', status: 'Registered' }),
      ).toStrictEqual({ currency: 'BRL', pixAddressId: 'pix-1' });
    });
  });

  describe('buildWithdrawalAutorampRequest', () => {
    it('builds a market withdrawal to a US bank account', () => {
      expect(
        buildWithdrawalAutorampRequest({
          currency: 'USD',
          routingNumber: '111000025',
          accountNumber: '0001112223',
        }),
      ).toStrictEqual({
        type: 'market',
        source_currencies: [
          { type: 'Crypto', token: 'mUSD', blockchain: 'Monad' },
        ],
        destination_currency: { type: 'Fiat', code: 'USD' },
        recipient_account: {
          type: 'Fiat',
          account_identifier: {
            type: 'ACH',
            routing_number: '111000025',
            account_number: '0001112223',
          },
        },
      });
    });

    it('builds a market withdrawal to a Pix key', () => {
      expect(
        buildWithdrawalAutorampRequest({
          currency: 'BRL',
          pixAddressId: 'pix-1',
        }),
      ).toStrictEqual({
        type: 'market',
        source_currencies: [
          { type: 'Crypto', token: 'mUSD', blockchain: 'Monad' },
        ],
        destination_currency: { type: 'Fiat', code: 'BRL' },
        recipient_account: { type: 'Pix', id: 'pix-1' },
      });
    });
  });

  describe('getWithdrawalPayoutReadiness', () => {
    it.each([
      ['USD', { usd: { ach: 'Active' } }],
      ['BRL', { brl: { pix: 'Active' } }],
    ] as const)(
      'is active for an own %s account when the rail is Active',
      (currency, rails) => {
        expect(
          getWithdrawalPayoutReadiness(abilitiesWith(rails), currency),
        ).toBe('active');
      },
    );

    it('also needs the third-party rail for someone else’s account', () => {
      const abilities = abilitiesWith({
        usd: { ach: 'Active', ach_thirdparty: 'Pending' },
      });

      expect(getWithdrawalPayoutReadiness(abilities, 'USD')).toBe('active');
      expect(
        getWithdrawalPayoutReadiness(abilities, 'USD', { thirdParty: true }),
      ).toBe('pending');
    });

    it('is active for someone else’s Pix key when both rails are Active', () => {
      expect(
        getWithdrawalPayoutReadiness(
          abilitiesWith({ brl: { pix: 'Active', pix_thirdparty: 'Active' } }),
          'BRL',
          { thirdParty: true },
        ),
      ).toBe('active');
    });

    it.each([
      ['missing', {}],
      ['Pending', { usd: { ach: 'Pending' } }],
      ['in Maintenance', { usd: { ach: 'Maintenance' } }],
    ] as const)('is pending when the rail is %s', (_case, rails) => {
      expect(getWithdrawalPayoutReadiness(abilitiesWith(rails), 'USD')).toBe(
        'pending',
      );
    });

    it.each(['Unavailable', 'Blocked'] as const)(
      'is blocked when a required rail is %s',
      (status) => {
        expect(
          getWithdrawalPayoutReadiness(
            abilitiesWith({ brl: { pix: 'Active', pix_thirdparty: status } }),
            'BRL',
            { thirdParty: true },
          ),
        ).toBe('blocked');
      },
    );

    it('is pending when the abilities have no payout section', () => {
      const abilities = {
        ...abilitiesWith({}),
        fiat_payout: undefined,
      } as unknown as NeoBankCustomerAbilities;

      expect(getWithdrawalPayoutReadiness(abilities, 'USD')).toBe('pending');
    });

    it('is active when mUSD on Monad allows Offramp, ignoring case', () => {
      expect(
        getWithdrawalPayoutReadiness(
          abilitiesWith({ usd: { ach: 'Active' } }, [
            cryptoOn(['Offramp'], 'MUSD', 'monad'),
          ]),
          'USD',
        ),
      ).toBe('active');
    });

    it.each([
      ['mUSD on Monad is missing', [cryptoOn(['Offramp'], 'USDC')]],
      [
        'mUSD is only on another chain',
        [cryptoOn(['Offramp'], 'mUSD', 'Ethereum')],
      ],
      ['mUSD on Monad lacks Offramp', [cryptoOn(['Onramp', 'Swap'])]],
      ['the list is empty', []],
    ])('is unavailable when %s and the rail is Active', (_case, currencies) => {
      expect(
        getWithdrawalPayoutReadiness(
          abilitiesWith({ usd: { ach: 'Active' } }, currencies),
          'USD',
        ),
      ).toBe('unavailable');
    });

    it('keeps a pending rail pending even when mUSD lacks Offramp', () => {
      expect(
        getWithdrawalPayoutReadiness(
          abilitiesWith({ usd: { ach: 'Pending' } }, []),
          'USD',
        ),
      ).toBe('pending');
    });

    it('fails open when the abilities have no currency list', () => {
      const abilities = {
        ...abilitiesWith({ usd: { ach: 'Active' } }),
        currencies: undefined,
      } as unknown as NeoBankCustomerAbilities;

      expect(getWithdrawalPayoutReadiness(abilities, 'USD')).toBe('active');
    });
  });
  describe('readWithdrawalAccounts', () => {
    it('reads a saved US bank account without its numbers', () => {
      expect(
        readWithdrawalAccounts(
          [
            {
              ...usBankAccount,
              label: 'Checking',
              bank_name: 'Test Bank',
              is_third_party: false,
            },
          ],
          [],
        ),
      ).toStrictEqual([
        {
          id: 'fa-1',
          currency: 'USD',
          status: 'Registered',
          label: 'Checking',
          bankName: 'Test Bank',
          isThirdParty: false,
          accountNumberLast4: '2223',
        },
      ]);
    });

    it('reads a third-party US bank account', () => {
      expect(
        readWithdrawalAccounts(
          [{ ...usBankAccount, is_third_party: true }],
          [],
        )[0]?.isThirdParty,
      ).toBe(true);
    });

    it('leaves out a missing label, bank name or account number', () => {
      expect(
        readWithdrawalAccounts(
          [
            {
              id: 'fa-2',
              status: 'RegistrationPending',
              currency: 'usd',
              label: null,
              bank_name: '',
            },
          ],
          [],
        ),
      ).toStrictEqual([
        {
          id: 'fa-2',
          currency: 'USD',
          status: 'RegistrationPending',
          isThirdParty: false,
        },
      ]);
    });

    it('skips a saved bank account in another currency', () => {
      expect(
        readWithdrawalAccounts(
          [usBankAccount, { ...usBankAccount, id: 'fa-eur', currency: 'EUR' }],
          [],
        ).map(({ id }) => id),
      ).toStrictEqual(['fa-1']);
    });

    it('skips a saved US bank account that is not ACH', () => {
      expect(
        readWithdrawalAccounts(
          [
            usBankAccount,
            {
              ...usBankAccount,
              id: 'fa-wire',
              bank_account_identifier: {
                type: 'WIRE',
                routing_number: '111000025',
                account_number: '0009998887',
              },
            },
          ],
          [],
        ).map(({ id }) => id),
      ).toStrictEqual(['fa-1']);
    });

    it('reads a saved Pix key without the key', () => {
      expect(readWithdrawalAccounts([], [pixAddress])).toStrictEqual([
        {
          id: 'pix-1',
          currency: 'BRL',
          status: 'Registered',
          label: 'Mom',
          isThirdParty: false,
          pixKeyType: 'EMAIL',
        },
      ]);
    });

    it('reads a saved Pix key that has no key details', () => {
      expect(
        readWithdrawalAccounts([], [{ id: 'pix-2', status: 'Registered' }]),
      ).toStrictEqual([
        {
          id: 'pix-2',
          currency: 'BRL',
          status: 'Registered',
          isThirdParty: false,
        },
      ]);
    });
  });

  describe('readWithdrawalAutoramps', () => {
    const saved = {
      fiatAddresses: [usBankAccount],
      pixAddresses: [pixAddress],
    };

    it('links a USD withdrawal autoramp to the account with its numbers', () => {
      expect(
        readWithdrawalAutoramps([usdWithdrawalAutoramp], saved),
      ).toStrictEqual([
        {
          id: 'ar-usd',
          status: 'Approved',
          currency: 'USD',
          depositAddress: '0xdeposit',
          accountId: 'fa-1',
        },
      ]);
    });

    it('links a BRL withdrawal autoramp to the Pix key with its key and type', () => {
      expect(
        readWithdrawalAutoramps([brlWithdrawalAutoramp], saved),
      ).toStrictEqual([
        {
          id: 'ar-brl',
          status: 'Created',
          currency: 'BRL',
          accountId: 'pix-1',
        },
      ]);
    });

    it('leaves the account out when no saved account matches', () => {
      const [usd, brl] = readWithdrawalAutoramps(
        [
          {
            ...usdWithdrawalAutoramp,
            recipient: {
              account_identifier: {
                type: 'ACH',
                routing_number: '111000025',
                account_number: '9999999999',
              },
            },
          },
          {
            ...brlWithdrawalAutoramp,
            recipient: {
              account: { type: 'PHONE', key: 'someone@example.com' },
            },
          },
        ],
        saved,
      );

      expect(usd).not.toHaveProperty('accountId');
      expect(brl).not.toHaveProperty('accountId');
    });

    it('does not link a Pix autoramp without a key', () => {
      expect(
        readWithdrawalAutoramps(
          [{ ...brlWithdrawalAutoramp, recipient: { account: {} } }],
          { fiatAddresses: [], pixAddresses: [{ id: 'pix-3', status: 'x' }] },
        )[0],
      ).not.toHaveProperty('accountId');
    });

    it('reads the deposit address only from a crypto rail', () => {
      const [withoutRails, fiatRail, emptyAddress] = readWithdrawalAutoramps(
        [
          { ...usdWithdrawalAutoramp, deposit_rails: undefined },
          {
            ...usdWithdrawalAutoramp,
            deposit_rails: [{ type: 'Ach', address: 'not-crypto' }],
          },
          {
            ...usdWithdrawalAutoramp,
            deposit_rails: [{ type: 'crypto', address: '' }],
          },
        ],
        saved,
      );

      expect(withoutRails).not.toHaveProperty('depositAddress');
      expect(fiatRail).not.toHaveProperty('depositAddress');
      expect(emptyAddress).not.toHaveProperty('depositAddress');
    });

    it('reads a currency code in any case and skips other currencies', () => {
      expect(
        readWithdrawalAutoramps(
          [
            {
              ...brlWithdrawalAutoramp,
              destination_currency: { type: 'Fiat', code: 'brl' },
            },
            {
              ...usdWithdrawalAutoramp,
              id: 'ar-eur',
              destination_currency: { type: 'Fiat', code: 'EUR' },
            },
            { id: 'ar-none', status: 'Created' },
          ],
          saved,
        ).map(({ id, currency }) => ({ id, currency })),
      ).toStrictEqual([{ id: 'ar-brl', currency: 'BRL' }]);
    });
  });
});
