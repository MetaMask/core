/**
 * Withdrawal (off-ramp) autoramps: mUSD on Monad in, USD or BRL out to a saved
 * bank account or Pix key. Kept apart from the deposit helpers in
 * `autorampAccount.ts`.
 */

import type { AutorampDestination } from './autoramp-types.js';
import type { CreateAutorampRequest } from './autorampAccount.js';
import type {
  NeoBankCustomerAbilities,
  NeoBankFiatAddress,
  NeoBankPayoutCurrency,
  NeoBankPixAddress,
  NeoBankWithdrawalAutorampResponse,
} from './NeoBankService.js';

/** The token every withdrawal sends. */
const WITHDRAWAL_SOURCE: AutorampDestination = {
  token: 'mUSD',
  blockchain: 'Monad',
};

/**
 * Where a withdrawal pays out: a saved US bank account (by its ACH numbers,
 * which MoonPay needs in the create) or a saved Pix key (by its id).
 */
export type WithdrawalRecipient =
  | { currency: 'USD'; routingNumber: string; accountNumber: string }
  | { currency: 'BRL'; pixAddressId: string };

/**
 * A withdrawal autoramp, without its recipient's details. mUSD sent to
 * `depositAddress` on Monad is paid out to the recipient.
 */
export type WithdrawalAutoramp = {
  id: string;
  status: string;
  /** Fiat the autoramp pays out in. */
  currency: NeoBankPayoutCurrency;
  /** Undefined until MoonPay attaches the crypto deposit rail. */
  depositAddress?: string;
  /** The {@link WithdrawalAccount} it pays out to, when one matches. */
  accountId?: string;
};

/**
 * A saved bank account or Pix key, without its account number or Pix key.
 */
export type WithdrawalAccount = {
  id: string;
  currency: NeoBankPayoutCurrency;
  /** MoonPay status, e.g. `RegistrationPending` or `Registered`. */
  status: string;
  label?: string;
  bankName?: string;
  /** Whether the account belongs to someone else. False for a Pix key. */
  isThirdParty: boolean;
  /** Last four digits of a US account number. */
  accountNumberLast4?: string;
  /** Pix key type, e.g. `EMAIL`. */
  pixKeyType?: string;
};

/**
 * Reads a payout currency code.
 *
 * @param code - Currency code in any case.
 * @returns `USD` or `BRL`, or undefined for any other code.
 */
function readPayoutCurrency(code: unknown): NeoBankPayoutCurrency | undefined {
  const upper = typeof code === 'string' ? code.toUpperCase() : undefined;
  return upper === 'USD' || upper === 'BRL' ? upper : undefined;
}

/**
 * Reads a non-empty string.
 *
 * @param value - Any value.
 * @returns The value when it is a non-empty string.
 */
function readText(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * Reads the saved accounts a withdrawal can pay out to: US bank accounts and
 * Pix keys. Account numbers and Pix keys are left out.
 *
 * @param fiatAddresses - From `getFiatAddresses`. Accounts that are not USD
 * ACH are skipped.
 * @param pixAddresses - From `getPixAddresses`.
 * @returns The saved accounts, US bank accounts first.
 */
export function readWithdrawalAccounts(
  fiatAddresses: readonly NeoBankFiatAddress[],
  pixAddresses: readonly NeoBankPixAddress[],
): WithdrawalAccount[] {
  const accounts: WithdrawalAccount[] = [];
  for (const address of fiatAddresses) {
    const identifierType = address.bank_account_identifier?.type;
    if (
      readPayoutCurrency(address.currency) !== 'USD' ||
      (identifierType !== undefined && identifierType.toUpperCase() !== 'ACH')
    ) {
      continue;
    }
    const label = readText(address.label);
    const bankName = readText(address.bank_name);
    const accountNumber = readText(
      address.bank_account_identifier?.account_number,
    );
    accounts.push({
      id: address.id,
      currency: 'USD',
      status: address.status,
      ...(label ? { label } : {}),
      ...(bankName ? { bankName } : {}),
      isThirdParty: address.is_third_party === true,
      ...(accountNumber ? { accountNumberLast4: accountNumber.slice(-4) } : {}),
    });
  }
  for (const address of pixAddresses) {
    const label = readText(address.label);
    const pixKeyType = readText(address.recipient?.account?.type);
    accounts.push({
      id: address.id,
      currency: 'BRL',
      status: address.status,
      ...(label ? { label } : {}),
      // MoonPay keeps no third-party flag on a Pix key.
      isThirdParty: false,
      ...(pixKeyType ? { pixKeyType } : {}),
    });
  }
  return accounts;
}

/**
 * Finds the saved account a withdrawal autoramp pays out to, matched as the
 * backend does: ACH numbers for USD, Pix key and type for BRL.
 *
 * @param autoramp - A withdrawal autoramp.
 * @param currency - Its payout currency.
 * @param saved - The caller's saved accounts.
 * @param saved.fiatAddresses - Saved US bank accounts.
 * @param saved.pixAddresses - Saved Pix keys.
 * @returns The saved account id, or undefined when none matches.
 */
function findWithdrawalAccountId(
  autoramp: NeoBankWithdrawalAutorampResponse,
  currency: NeoBankPayoutCurrency,
  {
    fiatAddresses,
    pixAddresses,
  }: {
    fiatAddresses: readonly NeoBankFiatAddress[];
    pixAddresses: readonly NeoBankPixAddress[];
  },
): string | undefined {
  if (currency === 'USD') {
    const identifier = autoramp.recipient?.account_identifier;
    const routingNumber = readText(identifier?.routing_number);
    const accountNumber = readText(identifier?.account_number);
    return fiatAddresses.find((address) => {
      const saved = readUsBankWithdrawalRecipient(address);
      return (
        saved?.currency === 'USD' &&
        saved.routingNumber === routingNumber &&
        saved.accountNumber === accountNumber
      );
    })?.id;
  }
  const account = autoramp.recipient?.account;
  const key = readText(account?.key);
  if (key === undefined) {
    return undefined;
  }
  return pixAddresses.find(
    (address) =>
      address.recipient?.account?.key === key &&
      address.recipient.account.type === account?.type,
  )?.id;
}

/**
 * Reads withdrawal autoramps and links each to the saved account it pays out
 * to. Autoramps paying out in a currency other than USD or BRL are skipped.
 *
 * @param autoramps - From `getWithdrawalAutoramps`.
 * @param saved - The caller's saved accounts, for the link.
 * @param saved.fiatAddresses - From `getFiatAddresses`.
 * @param saved.pixAddresses - From `getPixAddresses`.
 * @returns The withdrawal autoramps, without recipient details.
 */
export function readWithdrawalAutoramps(
  autoramps: readonly NeoBankWithdrawalAutorampResponse[],
  saved: {
    fiatAddresses: readonly NeoBankFiatAddress[];
    pixAddresses: readonly NeoBankPixAddress[];
  },
): WithdrawalAutoramp[] {
  const withdrawalAutoramps: WithdrawalAutoramp[] = [];
  for (const autoramp of autoramps) {
    const currency = readPayoutCurrency(autoramp.destination_currency?.code);
    if (currency === undefined) {
      continue;
    }
    const depositAddress = readText(
      autoramp.deposit_rails?.find(
        (rail) => rail.type?.toLowerCase() === 'crypto',
      )?.address,
    );
    const accountId = findWithdrawalAccountId(autoramp, currency, saved);
    withdrawalAutoramps.push({
      id: autoramp.id,
      status: autoramp.status,
      currency,
      ...(depositAddress ? { depositAddress } : {}),
      ...(accountId ? { accountId } : {}),
    });
  }
  return withdrawalAutoramps;
}

/**
 * Reads the withdrawal recipient of a saved US bank account.
 *
 * @param address - A saved bank account, e.g. from `getFiatAddresses`.
 * @returns The recipient, or undefined unless the account is USD by ACH with
 * both numbers.
 */
export function readUsBankWithdrawalRecipient(
  address: NeoBankFiatAddress,
): WithdrawalRecipient | undefined {
  const identifier = address.bank_account_identifier;
  if (
    address.currency?.toUpperCase() !== 'USD' ||
    identifier?.type.toUpperCase() !== 'ACH' ||
    !identifier.routing_number ||
    !identifier.account_number
  ) {
    return undefined;
  }
  return {
    currency: 'USD',
    routingNumber: identifier.routing_number,
    accountNumber: identifier.account_number,
  };
}

/**
 * Reads the withdrawal recipient of a saved Pix key.
 *
 * @param address - A saved Pix key, e.g. from `getPixAddresses`.
 * @returns The recipient.
 */
export function readPixWithdrawalRecipient(
  address: NeoBankPixAddress,
): WithdrawalRecipient {
  return { currency: 'BRL', pixAddressId: address.id };
}

/**
 * Standing withdrawal autoramp for one saved recipient, for
 * `POST /neobank/autoramps`. neobank-proxy sets the customer, checks that the
 * recipient is one of the caller's saved accounts, and returns the open
 * autoramp when that recipient already has one.
 *
 * @param recipient - The saved account to pay out to.
 * @returns MoonPay `POST /autoramps` market body.
 */
export function buildWithdrawalAutorampRequest(
  recipient: WithdrawalRecipient,
): CreateAutorampRequest {
  return {
    type: 'market',
    source_currencies: [{ type: 'Crypto', ...WITHDRAWAL_SOURCE }],
    destination_currency: { type: 'Fiat', code: recipient.currency },
    recipient_account:
      recipient.currency === 'USD'
        ? {
            type: 'Fiat',
            account_identifier: {
              type: 'ACH',
              routing_number: recipient.routingNumber,
              account_number: recipient.accountNumber,
            },
          }
        : { type: 'Pix', id: recipient.pixAddressId },
  };
}

/** Payout rail per currency, in MoonPay `fiat_payout` abilities. */
const PAYOUT_RAILS: Readonly<Record<NeoBankPayoutCurrency, string>> = {
  USD: 'ach',
  BRL: 'pix',
};

const BLOCKED_ABILITY_STATUSES: ReadonlySet<string> = new Set([
  'Unavailable',
  'Blocked',
]);

/**
 * Whether a withdrawal can be made now.
 *
 * - `active`: every required payout rail is Active and the customer may
 * offramp mUSD on Monad.
 * - `pending`: a required rail is not Active yet (Pending, Maintenance or
 * missing).
 * - `blocked`: a required rail is Unavailable or Blocked.
 * - `unavailable`: the rails are ready, but mUSD on Monad is missing from the
 * customer's `currencies` or lacks `Offramp`.
 */
export type WithdrawalPayoutReadiness =
  | 'active'
  | 'pending'
  | 'blocked'
  | 'unavailable';

/**
 * Reads whether a withdrawal can be made from the customer's abilities: the
 * payout rails first, then mUSD on Monad. A withdrawal to someone else's
 * account also needs the rail's third-party ability.
 *
 * @param abilities - Customer abilities, e.g. `vbaCustomerAbilities`.
 * @param currency - Payout currency.
 * @param options - Readiness options.
 * @param options.thirdParty - Whether the account belongs to someone else.
 * @returns The withdrawal readiness.
 */
export function getWithdrawalPayoutReadiness(
  abilities: NeoBankCustomerAbilities,
  currency: NeoBankPayoutCurrency,
  { thirdParty = false }: { thirdParty?: boolean } = {},
): WithdrawalPayoutReadiness {
  const rail = PAYOUT_RAILS[currency];
  const rails = thirdParty ? [rail, `${rail}_thirdparty`] : [rail];
  // Abilities stored before the payout section was read may lack it.
  const currencyRails =
    (
      abilities.fiat_payout as
        | NeoBankCustomerAbilities['fiat_payout']
        | undefined
    )?.[currency.toLowerCase()] ?? {};
  const statuses = rails.map((name) => currencyRails[name]);
  if (
    statuses.some(
      (status) => status !== undefined && BLOCKED_ABILITY_STATUSES.has(status),
    )
  ) {
    return 'blocked';
  }
  if (!statuses.every((status) => status === 'Active')) {
    return 'pending';
  }
  return canOfframpWithdrawalSource(abilities) ? 'active' : 'unavailable';
}

/**
 * Whether the customer may offramp mUSD on Monad. Fails open when
 * `currencies` is missing, like the deposit destination check.
 *
 * @param abilities - Customer abilities.
 * @returns False only when `currencies` lacks mUSD on Monad with `Offramp`.
 */
function canOfframpWithdrawalSource(
  abilities: NeoBankCustomerAbilities,
): boolean {
  const { currencies } = abilities as { currencies?: unknown };
  if (!Array.isArray(currencies)) {
    return true;
  }
  return (currencies as NeoBankCustomerAbilities['currencies']).some(
    ({ currency, flows }) =>
      currency?.type === 'Crypto' &&
      currency.token?.toLowerCase() === WITHDRAWAL_SOURCE.token.toLowerCase() &&
      currency.blockchain?.toLowerCase() ===
        WITHDRAWAL_SOURCE.blockchain.toLowerCase() &&
      Array.isArray(flows) &&
      flows.includes('Offramp'),
  );
}
