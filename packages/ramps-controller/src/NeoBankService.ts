import { BaseDataService, handleWhen } from '@metamask/base-data-service';
import type {
  CreateServicePolicyOptions,
  DataServiceCacheUpdatedEvent,
  DataServiceGranularCacheUpdatedEvent,
  DataServiceInvalidateQueriesAction,
} from '@metamask/base-data-service';
import { HttpError } from '@metamask/controller-utils';
import type { Messenger } from '@metamask/messenger';
import type { AuthenticationController } from '@metamask/profile-sync-controller';
import type { Infer, Struct } from '@metamask/superstruct';
import {
  array,
  nullable,
  optional,
  size,
  string,
  type,
  union,
} from '@metamask/superstruct';
import type { Json } from '@metamask/type-utils';

import packageJson from '../package.json';
import type {
  AutorampDepositInstructions,
  AutorampDepositRailsSummary,
  AutorampRemoteSnapshot,
  AutorampTransactionSummary,
  PixDepositInstructions,
  SepaDepositInstructions,
  UsBankDepositInstructions,
  UsBankDepositRail,
} from './autoramp-types.js';
import {
  readAutorampDestination,
  readAutorampSourceCurrency,
} from './autorampAccount.js';
import type { NeoBankServiceMethodActions } from './NeoBankService-method-action-types.js';
import { RAMPS_SDK_VERSION, RampsEnvironment } from './RampsService.js';
import { WalletRegistrationService } from './wallet-registration-service.js';
import type {
  RegistrationOutcome,
  RegistrationStatus,
} from './wallet-registration-service.js';

/**
 * Name of the NeoBankService messenger namespace.
 */
export const serviceName = 'NeoBankService';

/**
 * Determines whether a failed neo-bank request is worth re-issuing.
 *
 * 4xx responses describe the request or the account's state (e.g. 403
 * "Customer is not active", 422 validation), so repeating them only multiplies
 * the same rejection. 429 stays retryable alongside 5xx and non-HTTP
 * network/timeout errors.
 *
 * @param error - Error thrown while performing the request.
 * @returns `true` when the error is worth retrying.
 */
function isRetryableError(error: unknown): boolean {
  if (error instanceof HttpError) {
    if (error.httpStatus === 429) {
      return true;
    }
    return error.httpStatus < 400 || error.httpStatus >= 500;
  }
  return true;
}

/**
 * Minimal shape check for an autoramp payload: it must carry a non-empty `id`.
 * The full mapping is done by {@link mapNeoBankAutorampToRemoteSnapshot}.
 */
const AutorampResponseStruct = type({ id: size(string(), 1, Infinity) });

/**
 * The validated body of an autoramp response.
 */
type AutorampResponseBody = Infer<typeof AutorampResponseStruct>;

/**
 * An autoramp payload read only for its `deposit_rails`: any object is
 * accepted, and {@link extractPixDepositInstructions} tolerates anything in
 * `deposit_rails`.
 */
const PixAutorampResponseStruct = type({});

/**
 * Minimal shape check for the microdeposits list: an array of objects. The
 * items are returned unmodified.
 */
const MicrodepositListResponseStruct = array(type({}));

/**
 * Minimal shape check for the customer abilities response: an object with a
 * `fiat_deposit` object. The rest is returned unmodified.
 */
const CustomerAbilitiesResponseStruct = type({ fiat_deposit: type({}) });

/**
 * Minimal shape check for one autoramp transaction. Other fields are read
 * leniently when mapping.
 */
const AutorampTransactionResponseStruct = type({
  id: string(),
  status: string(),
});

/**
 * Builds a struct for a MoonPay list: either a paged object with an `items`
 * array or a raw array.
 *
 * @param itemStruct - Struct for each list item.
 * @returns Struct for the list response.
 */
function pagedListStruct<Item>(
  itemStruct: Struct<Item>,
): Struct<Item[] | { items: Item[] }> {
  return union([array(itemStruct), type({ items: array(itemStruct) })]);
}

const AutorampListResponseStruct = pagedListStruct(AutorampResponseStruct);

/** A saved bank account or Pix key: other fields are returned unmodified. */
const PayoutAddressStruct = type({
  id: size(string(), 1, Infinity),
  status: string(),
});

const PayoutAddressListResponseStruct = pagedListStruct(PayoutAddressStruct);

/** A withdrawal autoramp, checked only for its id and status. */
const WithdrawalAutorampResponseStruct = type({
  id: size(string(), 1, Infinity),
  status: string(),
});

const PixKeyInfoResponseStruct = type({
  name: string(),
  bank_name: optional(nullable(string())),
  ispb: optional(nullable(string())),
});

const WithdrawalLimitResponseStruct = type({
  currency: string(),
  limit: nullable(string()),
  used: string(),
  remaining: nullable(string()),
});

const WithdrawalQuotePreviewResponseStruct = type({
  amount_in: type({ amount: string() }),
  amount_out: type({ amount: string() }),
  rate: string(),
});

const AutorampTransactionListResponseStruct = pagedListStruct(
  AutorampTransactionResponseStruct,
);

/**
 * Drops `undefined` values so query params can be used in a query key.
 *
 * @param query - Query params as passed by the caller.
 * @returns The same params without `undefined` values.
 */
function toQueryKeyParams(query: NeoBankQueryParams): Record<string, Json> {
  return Object.fromEntries(
    Object.entries(query).filter(([, value]) => value !== undefined),
  ) as Record<string, Json>;
}

/**
 * Raw autoramp payload from the MetaMask Ramp API neo-bank proxy.
 * Shape mirrors MoonPay Enterprise `GET /api/autoramps/{autoramp_id}`.
 * The Ramp API handles partner auth / headers; the client only sends the
 * MetaMask bearer token.
 */
export type NeoBankAutorampResponse = {
  id: string;
  // eslint-disable-next-line @typescript-eslint/naming-convention -- MoonPay API field
  customer_id?: string;
  status: string;
  /**
   * Destination wallet when present on the proxy response.
   * Field name may evolve with the Ramp API contract.
   */
  // eslint-disable-next-line @typescript-eslint/naming-convention -- MoonPay API field
  wallet_address?: string;
  // eslint-disable-next-line @typescript-eslint/naming-convention -- MoonPay API field
  recipient_account?: {
    address?: string;
  };
  /**
   * Some MoonPay autoramp responses put the destination under `recipient`
   * instead of `recipient_account`.
   */
  recipient?: {
    address?: string;
  };
  // eslint-disable-next-line @typescript-eslint/naming-convention -- MoonPay API field
  deposit_rails?: unknown[];
  /**
   * Source fiat of the route. MoonPay lists the create's source currencies, a
   * fiat entry carrying the code core stores as the route's source currency.
   */
  // eslint-disable-next-line @typescript-eslint/naming-convention -- MoonPay API field
  source_currencies?: { type?: string; code?: string }[];
  /**
   * Token and chain the autoramp delivers to. The proxy compares this pair on
   * create, so it is the authoritative destination of a stored route.
   */
  // eslint-disable-next-line @typescript-eslint/naming-convention -- MoonPay API field
  destination_currency?: { type?: string; token?: string; blockchain?: string };
  /**
   * Reference senders must include on transfers when the autoramp uses
   * pay-by-reference. Absent or null otherwise.
   */
  // eslint-disable-next-line @typescript-eslint/naming-convention -- MoonPay API field
  inbound_payment_reference?: string | null;
  /**
   * Whether the autoramp accepts third-party payments. MoonPay derives it
   * from the create and can auto-enable it for some currencies depending on
   * the eligible rail, so the response is authoritative.
   */
  // eslint-disable-next-line @typescript-eslint/naming-convention -- MoonPay API field
  is_third_party?: boolean;
};

/**
 * A withdrawal (off-ramp) autoramp: mUSD in, fiat paid out to a saved bank
 * account or Pix key. Shape mirrors MoonPay `GET /api/autoramps` items and is
 * returned unmodified. `recipient` carries full account numbers or the Pix
 * key: use them to match a saved account, never persist them.
 */
export type NeoBankWithdrawalAutorampResponse = {
  id: string;
  status: string;
  /** `Offramp` for a withdrawal. */
  kind?: string;
  // eslint-disable-next-line @typescript-eslint/naming-convention -- MoonPay API field
  destination_currency?: { type?: string; code?: string };
  /** The crypto rail holds the address mUSD is sent to. */
  // eslint-disable-next-line @typescript-eslint/naming-convention -- MoonPay API field
  deposit_rails?: { type?: string; chain?: string; address?: string }[];
  recipient?: {
    type?: string;
    /** US bank account numbers. */
    // eslint-disable-next-line @typescript-eslint/naming-convention -- MoonPay API field
    account_identifier?: {
      type?: string;
      // eslint-disable-next-line @typescript-eslint/naming-convention -- MoonPay API field
      routing_number?: string;
      // eslint-disable-next-line @typescript-eslint/naming-convention -- MoonPay API field
      account_number?: string;
    };
    /** Pix key and its type. */
    account?: { type?: string; key?: string };
  };
  // eslint-disable-next-line @typescript-eslint/naming-convention -- MoonPay API field
  is_third_party?: boolean;
};

/**
 * A MoonPay microdeposit: a small test credit a bank sends when a user links
 * their account. Shape mirrors MoonPay `GET /api/customers/{id}/microdeposits`
 * and is returned unmodified. There is no id field, so consumers derive their
 * own key.
 */
export type NeoBankMicrodeposit = {
  /** Decimal string, e.g. `"0.34"`. */
  amount: string;
  /** Currency code, e.g. `"USD"`. */
  // eslint-disable-next-line @typescript-eslint/naming-convention -- MoonPay API field
  currency_code: string;
  /** ISO-8601 datetime. */
  // eslint-disable-next-line @typescript-eslint/naming-convention -- MoonPay API field
  created_at: string;
  // eslint-disable-next-line @typescript-eslint/naming-convention -- MoonPay API field
  counterparty_name?: string;
};

/**
 * Status of one MoonPay rail ability. Only `Active` lets the customer use the
 * rail.
 */
export type NeoBankAbilityStatus =
  | 'Active'
  | 'Pending'
  | 'Unavailable'
  | 'Blocked'
  | 'Maintenance';

/**
 * Rail statuses keyed by lowercase fiat code, then rail name, e.g. `usd.ach`
 * or `brl.pix_thirdparty`.
 */
export type NeoBankFiatAbilities = Record<
  string,
  Record<string, NeoBankAbilityStatus>
>;

/**
 * A MoonPay currency, as it appears in a customer's currency abilities.
 */
export type NeoBankAbilityCurrency =
  | { type: 'Fiat'; code: string }
  | { type: 'Crypto'; token: string; blockchain: string };

/**
 * What a MoonPay customer can do with one currency.
 */
export type NeoBankCurrencyAbility = {
  currency: NeoBankAbilityCurrency;
  flows: ('Onramp' | 'Offramp' | 'Swap' | 'Mint' | 'Redeem')[];
  /** Mint/redeem counterparts. Empty except for mint-only brand tokens. */
  counterparts: NeoBankAbilityCurrency[];
};

/**
 * A MoonPay customer's rail abilities. Shape mirrors MoonPay
 * `GET /api/customers/{id}/abilities` and is returned unmodified.
 */
export type NeoBankCustomerAbilities = {
  // eslint-disable-next-line @typescript-eslint/naming-convention -- MoonPay API field
  fiat_deposit: NeoBankFiatAbilities;
  // eslint-disable-next-line @typescript-eslint/naming-convention -- MoonPay API field
  fiat_payout: NeoBankFiatAbilities;
  /** What the customer can do with each currency it can currently use. */
  currencies: NeoBankCurrencyAbility[];
  /** Why a rail is `Unavailable`, keyed by rail name (e.g. `ach`). */
  // eslint-disable-next-line @typescript-eslint/naming-convention -- MoonPay API field
  blocking_abilities: Record<string, string>;
};

/**
 * Optional headers for neo-bank mutating requests.
 */
export type NeoBankRequestOptions = {
  /**
   * Forwarded as `Idempotency-Key` when set (MoonPay requires it on some POSTs;
   * neobank-proxy generates one when omitted).
   */
  idempotencyKey?: string;
};

/**
 * Query string values accepted by neo-bank GET helpers.
 */
export type NeoBankQueryParams = Record<
  string,
  string | number | boolean | undefined | null
>;

/**
 * A US bank account saved for withdrawals. Shape mirrors MoonPay
 * `GET /api/addresses/fiat/{customer_id}` items and is returned unmodified.
 * It carries full account numbers: use them to create a withdrawal, never
 * persist them.
 */
export type NeoBankFiatAddress = {
  id: string;
  /** `RegistrationPending` until MoonPay accepts the account, then `Registered`. */
  status: string;
  label?: string | null;
  /** Fiat code, e.g. `"USD"`. */
  currency?: string;
  bank_name?: string | null;
  is_third_party?: boolean;
  bank_account_identifier?: {
    type: string;
    routing_number?: string;
    account_number?: string;
  };
  created_at?: string;
  updated_at?: string;
};

/**
 * A Pix key saved for withdrawals. Shape mirrors MoonPay
 * `GET /api/addresses/pix/{customer_id}` items and is returned unmodified.
 */
export type NeoBankPixAddress = {
  id: string;
  status: string;
  label?: string | null;
  recipient?: {
    account?: { type?: string; key?: string };
    recipient?: {
      type?: string;
      given_name?: string;
      family_name?: string;
      name?: string;
    };
  };
  created_at?: string;
  updated_at?: string;
};

/** Pix key types MoonPay can look up. */
export type NeoBankPixKeyType = 'CPF' | 'CNPJ' | 'EMAIL' | 'PHONE' | 'EVP';

export type LookUpPixKeyParams = {
  pixKeyType: NeoBankPixKeyType;
  pixKey: string;
};

/** The holder and bank of a Pix key, from MoonPay `GET /api/pix-key-info`. */
export type NeoBankPixKeyInfo = {
  name: string;
  bank_name?: string | null;
  /** Brazilian bank identifier. */
  ispb?: string | null;
};

/**
 * How much the caller may still withdraw over a rolling 52 weeks, as decimal
 * strings in `currency`. That is the currency MoonPay enforces the limit in,
 * which can differ from the payout currency.
 */
export type NeoBankWithdrawalLimit = {
  currency: string;
  /** Null when the customer has no limit. */
  limit: string | null;
  used: string;
  /** An estimate. Null when the customer has no limit. */
  remaining: string | null;
  period_start?: string | null;
  period_end?: string | null;
};

/** A fiat currency a withdrawal can pay out in. */
export type NeoBankPayoutCurrency = 'USD' | 'BRL';

/**
 * A withdrawal estimate request: exactly one of `amountIn` (mUSD to send) and
 * `amountOut` (fiat to receive), as decimal strings.
 */
export type GetWithdrawalQuotePreviewParams = {
  destinationCurrency: NeoBankPayoutCurrency;
  isThirdParty?: boolean;
} & (
  | { amountIn: string; amountOut?: never }
  | { amountOut: string; amountIn?: never }
);

/** A MoonPay amount in a fiat or crypto currency. */
export type NeoBankAmount = {
  amount: string;
  currency?: NeoBankAbilityCurrency;
};

/**
 * A withdrawal estimate. Shape mirrors MoonPay
 * `GET /api/autoramps/quotes-preview` and is returned unmodified. The rate is
 * only set once the deposit lands.
 */
export type NeoBankWithdrawalQuotePreview = {
  amount_in: NeoBankAmount;
  amount_out: NeoBankAmount;
  rate: string;
  customer_fees?: Json;
  fee?: Json;
};

export type GetWalletRegistrationStatusParams = {
  address: string;
};

export type RegisterSelfHostedWalletParams = {
  address: string;
  message: string;
  signature: string;
  /**
   * Forwarded as `Idempotency-Key` on the neobank-proxy POST. Prefer a stable
   * key across retries of the same ownership body.
   */
  idempotencyKey?: string;
};

const MESSENGER_EXPOSED_METHODS = [
  'getAutoramp',
  'getAutoramps',
  'getWithdrawalAutoramps',
  'getWithdrawalAutoramp',
  'createWithdrawalAutoramp',
  'registerPixAddress',
  'getAutorampQuote',
  'createAutoramp',
  'getAutorampQuoteForAutoramp',
  'attachAutorampQuote',
  'getCustomer',
  'getMoonpayCustomerId',
  'getMicrodeposits',
  'getCustomerAbilities',
  'getWalletRegistrationStatus',
  'registerSelfHostedWallet',
  'getPixDepositInstructions',
  'getDepositInstructions',
  'listAutorampTransactions',
  'registerFiatAddress',
  'getFiatAddresses',
  'getPixAddresses',
  'lookUpPixKey',
  'getWithdrawalLimit',
  'getWithdrawalQuotePreview',
] as const;

/**
 * MoonPay's maximum `page_size` for its cursor lists.
 */
const LIST_PAGE_SIZE = 100;

/**
 * Invalidates cached queries for {@link NeoBankService}.
 */
export type NeoBankServiceInvalidateQueriesAction =
  DataServiceInvalidateQueriesAction<typeof serviceName>;

/**
 * Actions that {@link NeoBankService} exposes to other consumers.
 */
export type NeoBankServiceActions =
  | NeoBankServiceMethodActions
  | NeoBankServiceInvalidateQueriesAction;

type AllowedActions =
  AuthenticationController.AuthenticationControllerGetBearerTokenAction;

/**
 * Published when {@link NeoBankService}'s cache is updated.
 */
export type NeoBankServiceCacheUpdatedEvent = DataServiceCacheUpdatedEvent<
  typeof serviceName
>;

/**
 * Published when a key within {@link NeoBankService}'s cache is updated.
 */
export type NeoBankServiceGranularCacheUpdatedEvent =
  DataServiceGranularCacheUpdatedEvent<typeof serviceName>;

/**
 * Events that {@link NeoBankService} exposes to other consumers.
 */
export type NeoBankServiceEvents =
  | NeoBankServiceCacheUpdatedEvent
  | NeoBankServiceGranularCacheUpdatedEvent;

type AllowedEvents = never;

/**
 * The messenger restricted to actions and events accessed by
 * {@link NeoBankService}.
 */
export type NeoBankServiceMessenger = Messenger<
  typeof serviceName,
  NeoBankServiceActions | AllowedActions,
  NeoBankServiceEvents | AllowedEvents
>;

/**
 * Builds a path under the neobank-proxy global prefix.
 *
 * Live neobank-proxy (#1124) mounts routes at `/neobank` on the on-ramp.api
 * host (ALB path routing, no rewrite). Prefer this over `/api/v2/...` so Core
 * matches the proxy that ships.
 *
 * @param path - Path under `/neobank` (no leading slash).
 * @returns Absolute path segment for URL join against the Ramp API host.
 */
function getNeoBankPath(path: string): string {
  return `neobank/${path.replace(/^\//u, '')}`;
}

/**
 * Resolves the Ramp API host for neo-bank calls (same hosts as {@link RampsService}).
 *
 * @param environment - Ramp environment.
 * @returns Base URL.
 */
function getBaseUrl(environment: RampsEnvironment): string {
  switch (environment) {
    case RampsEnvironment.Production:
      return 'https://on-ramp.api.cx.metamask.io';
    case RampsEnvironment.Staging:
      return 'https://on-ramp.uat-api.cx.metamask.io';
    case RampsEnvironment.Development:
      return 'https://on-ramp.dev-api.cx.metamask.io';
    case RampsEnvironment.Local:
      return 'http://localhost:3000';
    default:
      throw new Error(`Invalid environment: ${String(environment)}`);
  }
}

/**
 * Reads the wallet an autoramp pays out to: the first non-empty string among
 * `wallet_address`, `recipient_account.address` and `recipient.address`. A
 * withdrawal autoramp's `recipient.address` is the bank holder's postal
 * address object, never a wallet.
 *
 * @param response - Proxy autoramp body.
 * @returns The wallet address, or undefined when none is a string.
 */
function readAutorampWalletAddress(
  response: NeoBankAutorampResponse,
): string | undefined {
  const candidates: unknown[] = [
    response.wallet_address,
    response.recipient_account?.address,
    response.recipient?.address,
  ];
  return candidates.find(
    (candidate): candidate is string =>
      typeof candidate === 'string' && candidate.length > 0,
  );
}

/**
 * Whether an autoramp is a withdrawal (off-ramp): a fiat destination or a
 * crypto source. Deposit state and readiness must never see one.
 *
 * @param response - Proxy autoramp body.
 * @returns Whether the autoramp pays out to fiat.
 */
function isWithdrawalAutoramp(response: NeoBankAutorampResponse): boolean {
  const isType = (currency: unknown, expected: string): boolean => {
    const value = (currency as { type?: unknown } | null | undefined)?.type;
    return typeof value === 'string' && value.toLowerCase() === expected;
  };
  if (isType(response.destination_currency, 'fiat')) {
    return true;
  }
  const sources: unknown[] = Array.isArray(response.source_currencies)
    ? response.source_currencies
    : [];
  return sources.some((currency) => isType(currency, 'crypto'));
}

/**
 * Maps a Ramp API / MoonPay-shaped autoramp response into the local remote snapshot.
 *
 * @param response - Proxy response body.
 * @returns Snapshot for the controller last-seen cursor.
 */
export function mapNeoBankAutorampToRemoteSnapshot(
  response: NeoBankAutorampResponse,
): AutorampRemoteSnapshot {
  const depositRails = response.deposit_rails;
  const hasDepositRails =
    Array.isArray(depositRails) && depositRails.length > 0;
  const currency = readDepositRailCurrency(depositRails);
  const sourceCurrency = readAutorampSourceCurrency(response.source_currencies);
  const destination = readAutorampDestination(response.destination_currency);
  const depositRailsSummary: AutorampDepositRailsSummary | undefined =
    hasDepositRails || response.status === 'Approved'
      ? {
          ready: response.status === 'Approved' && hasDepositRails,
          ...(currency ? { currency } : {}),
        }
      : undefined;

  return {
    id: response.id,
    customerId: response.customer_id,
    walletAddress: readAutorampWalletAddress(response),
    status: response.status,
    depositRailsSummary,
    ...(sourceCurrency ? { sourceCurrency } : {}),
    ...(destination ? { destination } : {}),
  };
}

/**
 * Reads the items of a validated MoonPay list (a paged object with an `items`
 * array, or a raw array).
 *
 * @param response - Validated proxy JSON body.
 * @returns Item list.
 */
function readPagedItems<Item>(response: Item[] | { items: Item[] }): Item[] {
  return Array.isArray(response) ? response : response.items;
}

/**
 * Reads the next-page cursor from a MoonPay paged list.
 * A raw array has no further page.
 *
 * @param response - Proxy JSON body.
 * @returns Next cursor, or undefined when this page is the last.
 */
function readNextCursor(response: unknown): string | undefined {
  if (
    response === null ||
    typeof response !== 'object' ||
    Array.isArray(response)
  ) {
    return undefined;
  }
  const { cursor } = response as { cursor?: unknown };
  return typeof cursor === 'string' && cursor.length > 0 ? cursor : undefined;
}

/**
 * Pulls the PIX deposit rail out of an autoramp `deposit_rails` array.
 *
 * @param depositRails - MoonPay `deposit_rails` value.
 * @returns PIX instructions, or null when no usable PIX rail is present.
 */
export function extractPixDepositInstructions(
  depositRails: unknown,
): PixDepositInstructions | null {
  if (!Array.isArray(depositRails)) {
    return null;
  }
  for (const rail of depositRails) {
    if (rail === null || typeof rail !== 'object') {
      continue;
    }
    const record = rail as Record<string, unknown>;
    if (record.type !== 'Pix') {
      continue;
    }
    if (
      typeof record.br_code !== 'string' ||
      record.br_code.length === 0 ||
      typeof record.instruction !== 'string' ||
      record.instruction.length === 0
    ) {
      continue;
    }
    const instructions: PixDepositInstructions = {
      brCode: record.br_code,
      instruction: record.instruction,
    };
    if (typeof record.pix_key === 'string' && record.pix_key.length > 0) {
      instructions.pixKey = record.pix_key;
    }
    if (typeof record.expires_at === 'string' && record.expires_at.length > 0) {
      instructions.expiresAt = record.expires_at;
    }
    return instructions;
  }
  return null;
}

/**
 * US rails in the order to prefer when an autoramp lists more than one.
 */
const US_BANK_DEPOSIT_RAILS: readonly UsBankDepositRail[] = [
  'ACH',
  'Wire',
  'RTP',
  'FedNow',
];

/**
 * Fiat code implied by each MoonPay `deposit_rails` type that the app reads.
 */
const DEPOSIT_RAIL_CURRENCIES: Readonly<Record<string, string>> = {
  Pix: 'BRL',
  SEPA: 'EUR',
  ACH: 'USD',
  Wire: 'USD',
  RTP: 'USD',
  FedNow: 'USD',
};

/**
 * Reads a non-empty string.
 *
 * @param value - Candidate value.
 * @returns The value, or undefined when missing, not a string, or empty.
 */
function readNonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * Reads a non-empty string field from a deposit rail.
 *
 * @param record - Deposit rail object.
 * @param key - MoonPay field name.
 * @returns The value, or undefined when missing or empty.
 */
function readRailString(
  record: Record<string, unknown>,
  key: string,
): string | undefined {
  return readNonEmptyString(record[key]);
}

/**
 * Lists the object entries of a MoonPay `deposit_rails` value.
 *
 * @param depositRails - MoonPay `deposit_rails` value.
 * @returns Rail objects, skipping anything that is not an object.
 */
function readDepositRails(depositRails: unknown): Record<string, unknown>[] {
  if (!Array.isArray(depositRails)) {
    return [];
  }
  return depositRails.filter(
    (rail): rail is Record<string, unknown> =>
      rail !== null && typeof rail === 'object',
  );
}

/**
 * Fiat of the rail {@link NeoBankService.getDepositInstructions} would return.
 * Incomplete rails do not count, so a stub PIX entry cannot label an ACH account
 * as BRL. SEPA is included when it has an IBAN, which is the EUR equivalent.
 *
 * @param depositRails - MoonPay `deposit_rails` value.
 * @returns Uppercase fiat code, or undefined when no rail is complete.
 */
function readDepositRailCurrency(depositRails: unknown): string | undefined {
  if (extractPixDepositInstructions(depositRails)) {
    return DEPOSIT_RAIL_CURRENCIES.Pix;
  }
  if (extractUsBankDepositInstructions(depositRails)) {
    return DEPOSIT_RAIL_CURRENCIES.ACH;
  }
  if (extractSepaDepositInstructions(depositRails)) {
    return DEPOSIT_RAIL_CURRENCIES.SEPA;
  }
  return undefined;
}

/**
 * Pulls US bank transfer details out of an autoramp `deposit_rails` array.
 * ACH is preferred, then Wire, RTP, and FedNow.
 *
 * @param depositRails - MoonPay `deposit_rails` value.
 * @returns US bank details, or null when no complete US rail is present.
 */
export function extractUsBankDepositInstructions(
  depositRails: unknown,
): UsBankDepositInstructions | null {
  const rails = readDepositRails(depositRails);
  for (const railType of US_BANK_DEPOSIT_RAILS) {
    for (const record of rails) {
      if (record.type !== railType) {
        continue;
      }
      const accountHolder = readRailString(record, 'recipient_name');
      const routingNumber = readRailString(record, 'routing_number');
      const accountNumber = readRailString(record, 'account_number');
      const bankName = readRailString(record, 'bank_name');
      if (!accountHolder || !routingNumber || !accountNumber || !bankName) {
        continue;
      }
      const instructions: UsBankDepositInstructions = {
        rail: railType,
        accountHolder,
        routingNumber,
        accountNumber,
        bankName,
      };
      const bankAddress = readRailString(record, 'bank_address');
      if (bankAddress) {
        instructions.bankAddress = bankAddress;
      }
      const accountHolderAddress = readRailString(record, 'recipient_address');
      if (accountHolderAddress) {
        instructions.accountHolderAddress = accountHolderAddress;
      }
      return instructions;
    }
  }
  return null;
}

/**
 * Pulls SEPA transfer details out of an autoramp `deposit_rails` array.
 *
 * @param depositRails - MoonPay `deposit_rails` value.
 * @returns SEPA details, or null when no usable SEPA rail is present.
 */
export function extractSepaDepositInstructions(
  depositRails: unknown,
): SepaDepositInstructions | null {
  for (const record of readDepositRails(depositRails)) {
    if (record.type !== 'SEPA') {
      continue;
    }
    const iban = readRailString(record, 'iban')?.replace(/\s+/gu, '');
    if (!iban) {
      continue;
    }
    const instructions: SepaDepositInstructions = { iban };
    const bic = readRailString(record, 'bic');
    if (bic) {
      instructions.bic = bic;
    }
    const accountHolder = readRailString(record, 'beneficiary_name');
    if (accountHolder) {
      instructions.accountHolder = accountHolder;
    }
    const bankName = readRailString(record, 'name');
    if (bankName) {
      instructions.bankName = bankName;
    }
    const bankAddress = readRailString(record, 'address');
    if (bankAddress) {
      instructions.bankAddress = bankAddress;
    }
    return instructions;
  }
  return null;
}

/**
 * Reads a decimal amount from a MoonPay `Amount` object.
 *
 * @param value - `source_amount` or `destination_amount`.
 * @returns Decimal string, or undefined.
 */
function readAmount(value: unknown): string | undefined {
  if (value === null || typeof value !== 'object') {
    return undefined;
  }
  const { amount } = value as { amount?: unknown };
  return typeof amount === 'string' && amount.length > 0 ? amount : undefined;
}

/**
 * Client for MetaMask Ramp API neo-bank endpoints (MoonPay Enterprise proxy).
 *
 * Lives alongside {@link RampsService} and {@link TransakService}. Authentication
 * and MoonPay partner headers are handled by the Ramp API; this service only
 * attaches the MetaMask user bearer token.
 *
 * Paths use the neobank-proxy `/neobank` prefix on the on-ramp.api host.
 */
export class NeoBankService extends BaseDataService<
  typeof serviceName,
  NeoBankServiceMessenger
> {
  readonly #fetch: typeof fetch;

  readonly #environment: RampsEnvironment;

  readonly #context: string;

  readonly #baseUrlOverride?: string;

  #walletRegistrationService: WalletRegistrationService | undefined;

  constructor({
    messenger,
    environment = RampsEnvironment.Staging,
    context,
    fetch: fetchFunction,
    policyOptions = {},
    baseUrlOverride,
  }: {
    messenger: NeoBankServiceMessenger;
    environment?: RampsEnvironment;
    context: string;
    fetch: typeof fetch;
    policyOptions?: CreateServicePolicyOptions;
    baseUrlOverride?: string;
  }) {
    super({
      name: serviceName,
      messenger,
      policyOptions: {
        retryFilterPolicy: handleWhen(isRetryableError),
        ...policyOptions,
      },
    });
    this.#fetch = fetchFunction;
    this.#environment = environment;
    this.#context = context;
    this.#baseUrlOverride = baseUrlOverride;

    this.messenger.registerMethodActionHandlers(
      this,
      MESSENGER_EXPOSED_METHODS,
    );
  }

  #getBaseUrl(): string {
    if (this.#baseUrlOverride) {
      return this.#baseUrlOverride;
    }
    return getBaseUrl(this.#environment);
  }

  /**
   * Lazily builds the wallet registration client. Deferred so constructing the
   * service never resolves the base URL eagerly (an invalid environment only
   * throws when a request is made, matching the other neo-bank methods).
   *
   * @returns The wallet registration client.
   */
  #getWalletRegistrationService(): WalletRegistrationService {
    this.#walletRegistrationService ??= new WalletRegistrationService({
      fetch: this.#fetch,
      baseUrl: this.#getBaseUrl(),
      getAuthToken: async (): Promise<string> =>
        this.messenger.call('AuthenticationController:getBearerToken'),
    });
    return this.#walletRegistrationService;
  }

  async #getRequestHeaders(
    options: NeoBankRequestOptions = {},
  ): Promise<Record<string, string>> {
    const bearerToken = await this.messenger.call(
      'AuthenticationController:getBearerToken',
    );
    const headers: Record<string, string> = {
      Authorization: `Bearer ${bearerToken}`,
    };
    if (options.idempotencyKey) {
      headers['Idempotency-Key'] = options.idempotencyKey;
    }
    return headers;
  }

  #buildUrl(path: string, query?: NeoBankQueryParams): URL {
    const url = new URL(getNeoBankPath(path), this.#getBaseUrl());
    url.searchParams.set('sdk', RAMPS_SDK_VERSION);
    url.searchParams.set('controller', packageJson.version);
    url.searchParams.set('context', this.#context);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== null) {
          url.searchParams.set(key, String(value));
        }
      }
    }
    return url;
  }

  /**
   * Throws an {@link HttpError} that carries the upstream response body.
   *
   * The neobank-proxy mirrors MoonPay's status *and* body verbatim, so the
   * body is usually the only place that explains a 4xx (e.g. which field or
   * permission was rejected). Dropping it makes failures undiagnosable.
   *
   * @param url - Request URL, for context in the message.
   * @param response - Non-OK fetch response.
   */
  async #throwHttpError(url: URL, response: Response): Promise<never> {
    let detail = '';
    try {
      const body = (await response.text()).trim();
      if (body) {
        detail = ` - ${body.slice(0, 500)}`;
      }
    } catch {
      // Body already consumed or unreadable; the status alone still helps.
    }
    throw new HttpError(
      response.status,
      `Fetching '${url.toString()}' failed with status '${response.status}'${detail}`,
    );
  }

  /**
   * Performs one authenticated GET.
   *
   * @param path - Path under `/neobank`.
   * @param query - Optional query params.
   * @returns Parsed JSON body.
   */
  async #getJson<ResponseBody extends Json = Json>(
    path: string,
    query?: NeoBankQueryParams,
  ): Promise<ResponseBody> {
    const url = this.#buildUrl(path, query);
    const headers = await this.#getRequestHeaders();
    const fetchResponse = await this.#fetch(url, { headers });
    if (!fetchResponse.ok) {
      await this.#throwHttpError(url, fetchResponse);
    }
    return fetchResponse.json() as Promise<ResponseBody>;
  }

  /**
   * Performs one authenticated JSON POST.
   *
   * @param path - Path under `/neobank`.
   * @param body - JSON request body.
   * @param options - Optional idempotency key.
   * @returns Parsed JSON body.
   */
  async #postJson<ResponseBody extends Json = Json>(
    path: string,
    body: Record<string, unknown>,
    options: NeoBankRequestOptions,
  ): Promise<ResponseBody> {
    const url = this.#buildUrl(path);
    const headers = await this.#getRequestHeaders(options);
    headers['Content-Type'] = 'application/json';
    const fetchResponse = await this.#fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    if (!fetchResponse.ok) {
      await this.#throwHttpError(url, fetchResponse);
    }
    return fetchResponse.json() as Promise<ResponseBody>;
  }

  /**
   * Reads every page of a MoonPay cursor list at the maximum `page_size`,
   * stopping when a cursor repeats.
   *
   * @param method - Service method name, for the query key.
   * @param path - Path under `/neobank`.
   * @param listStruct - Struct for one page.
   * @returns The items of every page.
   */
  async #fetchAllPages<Item extends Json>(
    method: string,
    path: string,
    listStruct: Struct<Item[] | { items: Item[] }>,
  ): Promise<Item[]> {
    const items: Item[] = [];
    const seenCursors = new Set<string>();
    let cursor: string | undefined;

    do {
      const query: NeoBankQueryParams = { page_size: LIST_PAGE_SIZE, cursor };
      const response = await this.fetchQuery({
        queryKey: [`${this.name}:${method}`, toQueryKeyParams(query)],
        staleTime: 0,
        gcTime: 0,
        responseStruct: listStruct,
        queryFn: async () =>
          await this.#getJson<Item[] | { items: Item[] }>(path, query),
      });
      items.push(...readPagedItems(response));
      const nextCursor = readNextCursor(response);
      if (nextCursor === undefined || seenCursors.has(nextCursor)) {
        break;
      }
      seenCursors.add(nextCursor);
      cursor = nextCursor;
    } while (cursor !== undefined);

    return items;
  }

  /**
   * Reads every page of a list that answers 404 while the caller has no
   * MoonPay customer yet, resolving `[]` then.
   *
   * @param method - Service method name, for the query key.
   * @param path - Path under `/neobank`.
   * @returns The items of every page.
   */
  async #fetchPayoutAddresses(
    method: string,
    path: string,
  ): Promise<Infer<typeof PayoutAddressStruct>[]> {
    try {
      return await this.#fetchAllPages(
        method,
        path,
        PayoutAddressListResponseStruct,
      );
    } catch (error) {
      if ((error as { httpStatus?: unknown }).httpStatus === 404) {
        return [];
      }
      throw error;
    }
  }

  /**
   * Fetches an autoramp account via neobank-proxy
   * `GET /neobank/autoramps/{autoramp_id}` (MoonPay
   * `GET /api/autoramps/{autoramp_id}`).
   *
   * @param autorampId - MoonPay / Ramp API autoramp id.
   * @returns Remote snapshot for controller apply/refresh.
   */
  async getAutoramp(autorampId: string): Promise<AutorampRemoteSnapshot> {
    const response = await this.fetchQuery({
      queryKey: [`${this.name}:getAutoramp`, autorampId],
      staleTime: 0,
      gcTime: 0,
      responseStruct: AutorampResponseStruct,
      queryFn: async () =>
        this.#getJson<AutorampResponseBody>(
          `autoramps/${encodeURIComponent(autorampId)}`,
        ),
    });
    return mapNeoBankAutorampToRemoteSnapshot(
      response as NeoBankAutorampResponse,
    );
  }

  /**
   * Fetches the caller's autoramp accounts, following MoonPay `cursor` pages
   * until the list is complete. neobank-proxy scopes the list to the caller's
   * customer from the verified JWT. Each request uses MoonPay's maximum
   * `page_size`. Withdrawal autoramps (a fiat destination or a crypto source)
   * are left out: they are not deposit routes.
   *
   * @returns Remote snapshots of the deposit autoramps on every page.
   */
  async getAutoramps(): Promise<AutorampRemoteSnapshot[]> {
    const autoramps = await this.#fetchAllPages(
      'getAutoramps',
      'autoramps',
      AutorampListResponseStruct,
    );
    return (autoramps as NeoBankAutorampResponse[])
      .filter((autoramp) => !isWithdrawalAutoramp(autoramp))
      .map(mapNeoBankAutorampToRemoteSnapshot);
  }

  /**
   * Fetches the caller's withdrawal autoramps (a fiat destination or a crypto
   * source) from the same list as {@link NeoBankService.getAutoramps}. A 404
   * means there is no customer yet and resolves `[]`.
   *
   * @returns The withdrawal autoramps on every page, unmodified.
   */
  async getWithdrawalAutoramps(): Promise<NeoBankWithdrawalAutorampResponse[]> {
    let autoramps: NeoBankAutorampResponse[];
    try {
      autoramps = (await this.#fetchAllPages(
        'getWithdrawalAutoramps',
        'autoramps',
        AutorampListResponseStruct,
      )) as NeoBankAutorampResponse[];
    } catch (error) {
      if ((error as { httpStatus?: unknown }).httpStatus === 404) {
        return [];
      }
      throw error;
    }
    return autoramps.filter(
      isWithdrawalAutoramp,
    ) as NeoBankWithdrawalAutorampResponse[];
  }

  /**
   * Fetches one withdrawal autoramp via neobank-proxy
   * `GET /neobank/autoramps/{autoramp_id}`, never from the cache.
   *
   * @param autorampId - MoonPay autoramp id.
   * @returns The autoramp, unmodified.
   */
  async getWithdrawalAutoramp(
    autorampId: string,
  ): Promise<NeoBankWithdrawalAutorampResponse> {
    const response = await this.fetchQuery({
      queryKey: [`${this.name}:getWithdrawalAutoramp`, autorampId],
      staleTime: 0,
      gcTime: 0,
      responseStruct: WithdrawalAutorampResponseStruct,
      queryFn: async () =>
        await this.#getJson<Infer<typeof WithdrawalAutorampResponseStruct>>(
          `autoramps/${encodeURIComponent(autorampId)}`,
        ),
    });
    return response;
  }

  /**
   * Creates a withdrawal autoramp via neobank-proxy `POST /neobank/autoramps`.
   * For a recipient that already has an open withdrawal autoramp, the proxy
   * returns that one. A refusal throws an {@link HttpError} whose message
   * carries the proxy's `code` (e.g. `AUTORAMP_LIMIT_REACHED`).
   *
   * @param body - Market create body, e.g. from `buildWithdrawalAutorampRequest`.
   * @param options - Optional idempotency key.
   * @returns The autoramp, unmodified.
   */
  async createWithdrawalAutoramp(
    body: Record<string, unknown>,
    options: NeoBankRequestOptions = {},
  ): Promise<NeoBankWithdrawalAutorampResponse> {
    const response = await this.executeMutation({
      mutationKey: [`${this.name}:createWithdrawalAutoramp`],
      responseStruct: WithdrawalAutorampResponseStruct,
      mutationFn: async () =>
        await this.#postJson<Infer<typeof WithdrawalAutorampResponseStruct>>(
          'autoramps',
          body,
          options,
        ),
    });
    return response;
  }

  /**
   * Loads PIX deposit instructions for an autoramp.
   *
   * Calls `GET /neobank/autoramps/{id}` and reads the `type: Pix` rail
   * (`br_code`, `instruction`, optional `pix_key`). Returns null until MoonPay
   * has attached deposit rails (typically once the autoramp is Approved).
   *
   * @param autorampId - MoonPay autoramp id.
   * @returns PIX instructions, or null when the rail is not ready.
   */
  async getPixDepositInstructions(
    autorampId: string,
  ): Promise<PixDepositInstructions | null> {
    const response = await this.fetchQuery({
      queryKey: [`${this.name}:getPixDepositInstructions`, autorampId],
      staleTime: 0,
      gcTime: 0,
      responseStruct: PixAutorampResponseStruct,
      queryFn: async () =>
        this.#getJson<Infer<typeof PixAutorampResponseStruct>>(
          `autoramps/${encodeURIComponent(autorampId)}`,
        ),
    });
    return extractPixDepositInstructions(
      (response as Pick<NeoBankAutorampResponse, 'deposit_rails'>)
        .deposit_rails,
    );
  }

  /**
   * Loads deposit details for an autoramp, whichever rail it has.
   *
   * Calls `GET /neobank/autoramps/{id}` and reads the PIX rail, or else a US
   * bank rail (`ACH`, `Wire`, `RTP`, or `FedNow`), or else the SEPA rail.
   * SEPA details also carry the autoramp's `inbound_payment_reference` as
   * `paymentReference` when MoonPay uses pay-by-reference, and `is_third_party`
   * as `isThirdParty` when the response has one.
   * Returns null until MoonPay has attached a supported rail. MoonPay only
   * verifies the rail at `Approved`, so callers should not show these details
   * before then.
   *
   * @param autorampId - MoonPay autoramp id.
   * @returns Deposit details discriminated by `type`, or null.
   */
  async getDepositInstructions(
    autorampId: string,
  ): Promise<AutorampDepositInstructions | null> {
    const response = await this.fetchQuery({
      queryKey: [`${this.name}:getDepositInstructions`, autorampId],
      staleTime: 0,
      gcTime: 0,
      responseStruct: PixAutorampResponseStruct,
      queryFn: async () =>
        this.#getJson<Infer<typeof PixAutorampResponseStruct>>(
          `autoramps/${encodeURIComponent(autorampId)}`,
        ),
    });
    const {
      deposit_rails: depositRails,
      inbound_payment_reference: inboundPaymentReference,
      is_third_party: isThirdParty,
    } = response as Pick<
      NeoBankAutorampResponse,
      'deposit_rails' | 'inbound_payment_reference' | 'is_third_party'
    >;
    const pix = extractPixDepositInstructions(depositRails);
    if (pix) {
      return { type: 'Pix', ...pix };
    }
    const usBank = extractUsBankDepositInstructions(depositRails);
    if (usBank) {
      return { type: 'UsBank', ...usBank };
    }
    const sepa = extractSepaDepositInstructions(depositRails);
    if (!sepa) {
      return null;
    }
    const paymentReference = readNonEmptyString(inboundPaymentReference);
    return {
      type: 'Sepa',
      ...sepa,
      ...(paymentReference ? { paymentReference } : {}),
      ...(typeof isThirdParty === 'boolean' ? { isThirdParty } : {}),
    };
  }

  /**
   * Lists the newest page of transactions for one autoramp via
   * `GET /neobank/autoramp-transactions?autoramp_id=&sort_order=desc`.
   *
   * This is the first page only, not the full history. Poll `status`
   * (`Completed`, `Failed`, …). The deprecated `state` field is ignored.
   *
   * @param autorampId - MoonPay autoramp id.
   * @param options - Optional page size. Omitted requests use the API default.
   * @param options.pageSize - `page_size` query value. Callers that diff
   * status pass 50.
   * @returns Transaction summaries from the newest page.
   */
  async listAutorampTransactions(
    autorampId: string,
    options?: { pageSize?: number },
  ): Promise<AutorampTransactionSummary[]> {
    const query: NeoBankQueryParams = {
      autoramp_id: autorampId,
      sort_order: 'desc',
      ...(options?.pageSize === undefined
        ? {}
        : { page_size: options.pageSize }),
    };
    const response = await this.fetchQuery({
      queryKey: [
        `${this.name}:listAutorampTransactions`,
        toQueryKeyParams(query),
      ],
      staleTime: 0,
      gcTime: 0,
      responseStruct: AutorampTransactionListResponseStruct,
      queryFn: async () =>
        this.#getJson<Infer<typeof AutorampTransactionListResponseStruct>>(
          'autoramp-transactions',
          query,
        ),
    });
    return readPagedItems(response).map((transaction) => {
      const record = transaction as typeof transaction & {
        autoramp_id?: unknown;
        source_amount?: unknown;
        destination_amount?: unknown;
        created_at?: unknown;
      };
      const createdAt =
        typeof record.created_at === 'string' && record.created_at.length > 0
          ? record.created_at
          : undefined;
      return {
        id: record.id,
        autorampId:
          typeof record.autoramp_id === 'string'
            ? record.autoramp_id
            : autorampId,
        status: record.status,
        sourceAmount: readAmount(record.source_amount),
        destinationAmount: readAmount(record.destination_amount),
        createdAt,
      };
    });
  }

  /**
   * Registers a Pix address via neobank-proxy `POST /neobank/addresses/pix`.
   * Body is forwarded as opaque JSON (MoonPay address schema).
   *
   * @param body - Pix address registration payload.
   * @param options - Optional idempotency key.
   * @returns Parsed proxy JSON response.
   */
  async registerPixAddress(
    body: Record<string, unknown>,
    options: NeoBankRequestOptions = {},
  ): Promise<Json> {
    return this.executeMutation({
      mutationKey: [`${this.name}:registerPixAddress`],
      mutationFn: async () => this.#postJson('addresses/pix', body, options),
    });
  }

  /**
   * Fetches an autoramp quote via neobank-proxy `GET /neobank/autoramps/quote`.
   *
   * @param query - Quote query params (forwarded as-is).
   * @returns Parsed proxy JSON response.
   */
  async getAutorampQuote(query: NeoBankQueryParams = {}): Promise<Json> {
    return this.fetchQuery({
      queryKey: [`${this.name}:getAutorampQuote`, toQueryKeyParams(query)],
      staleTime: 0,
      gcTime: 0,
      queryFn: async () => this.#getJson('autoramps/quote', query),
    });
  }

  /**
   * Creates an autoramp from a signed quote via neobank-proxy
   * `POST /neobank/autoramps` (MoonPay `POST /api/autoramps`).
   *
   * @param body - CreateAutoramp / signed-quote payload (forwarded as-is).
   * @param options - Optional idempotency key.
   * @returns Remote snapshot for controller apply/refresh.
   */
  async createAutoramp(
    body: Record<string, unknown>,
    options: NeoBankRequestOptions = {},
  ): Promise<AutorampRemoteSnapshot> {
    const response = await this.executeMutation({
      mutationKey: [`${this.name}:createAutoramp`],
      responseStruct: AutorampResponseStruct,
      mutationFn: async () =>
        this.#postJson<AutorampResponseBody>('autoramps', body, options),
    });
    return mapNeoBankAutorampToRemoteSnapshot(
      response as NeoBankAutorampResponse,
    );
  }

  /**
   * Fetches a quote for an existing autoramp via neobank-proxy
   * `GET /neobank/autoramps/{autoramp_id}/quote`.
   *
   * @param autorampId - Autoramp id.
   * @param query - Quote query params (forwarded as-is).
   * @returns Parsed proxy JSON response.
   */
  async getAutorampQuoteForAutoramp(
    autorampId: string,
    query: NeoBankQueryParams = {},
  ): Promise<Json> {
    return this.fetchQuery({
      queryKey: [
        `${this.name}:getAutorampQuoteForAutoramp`,
        autorampId,
        toQueryKeyParams(query),
      ],
      staleTime: 0,
      gcTime: 0,
      queryFn: async () =>
        this.#getJson(
          `autoramps/${encodeURIComponent(autorampId)}/quote`,
          query,
        ),
    });
  }

  /**
   * Attaches a signed quote to an autoramp via neobank-proxy
   * `POST /neobank/autoramps/{autoramp_id}/quotes`.
   *
   * @param autorampId - Autoramp id.
   * @param body - Quote attachment payload (forwarded as-is).
   * @param options - Optional idempotency key.
   * @returns Parsed proxy JSON response.
   */
  async attachAutorampQuote(
    autorampId: string,
    body: Record<string, unknown>,
    options: NeoBankRequestOptions = {},
  ): Promise<Json> {
    return this.executeMutation({
      mutationKey: [`${this.name}:attachAutorampQuote`, autorampId],
      mutationFn: async () =>
        this.#postJson(
          `autoramps/${encodeURIComponent(autorampId)}/quotes`,
          body,
          options,
        ),
    });
  }

  /**
   * Fetches the caller's customer via neobank-proxy `GET /neobank/customers/me`,
   * where the proxy resolves the caller from the verified JWT `sub`.
   *
   * @returns Parsed proxy JSON response.
   */
  async getCustomer(): Promise<Json> {
    return this.fetchQuery({
      queryKey: [`${this.name}:getCustomer`],
      staleTime: 0,
      gcTime: 0,
      queryFn: async () => this.#getJson('customers/me'),
    });
  }

  /**
   * Resolves Iron's internal customer id via neobank-proxy `GET /neobank/customers/me`.
   *
   * @returns Iron's internal customer id.
   */
  async getMoonpayCustomerId(): Promise<string> {
    return await this.#getWalletRegistrationService().getMoonpayCustomerId();
  }

  /**
   * Lists the caller's bank-link microdeposits via neobank-proxy
   * `GET /neobank/customers/me/microdeposits` (MoonPay
   * `GET /api/customers/{id}/microdeposits`).
   *
   * A 404 means there is no customer or no deposits yet and resolves `[]`.
   * Any other non-2xx response throws an {@link HttpError}.
   *
   * @returns MoonPay microdeposits, unmodified.
   */
  async getMicrodeposits(): Promise<NeoBankMicrodeposit[]> {
    let response: Infer<typeof MicrodepositListResponseStruct>;
    try {
      response = await this.fetchQuery({
        queryKey: [`${this.name}:getMicrodeposits`],
        staleTime: 0,
        gcTime: 0,
        responseStruct: MicrodepositListResponseStruct,
        queryFn: async () =>
          this.#getJson<Infer<typeof MicrodepositListResponseStruct>>(
            'customers/me/microdeposits',
          ),
      });
    } catch (error) {
      if ((error as { httpStatus?: unknown }).httpStatus === 404) {
        return [];
      }
      throw error;
    }
    return response as NeoBankMicrodeposit[];
  }

  /**
   * Reads the caller's rail abilities via neobank-proxy
   * `GET /neobank/customers/me/abilities` (MoonPay
   * `GET /api/customers/{id}/abilities`).
   *
   * MoonPay rejects an autoramp create with a 422 when the rail it needs is not
   * `Active`, even for an `Active` customer. Any non-2xx response, including a
   * 404 when there is no customer yet, throws an {@link HttpError}.
   *
   * @returns MoonPay customer abilities, unmodified.
   */
  async getCustomerAbilities(): Promise<NeoBankCustomerAbilities> {
    const response = await this.fetchQuery({
      queryKey: [`${this.name}:getCustomerAbilities`],
      staleTime: 0,
      gcTime: 0,
      responseStruct: CustomerAbilitiesResponseStruct,
      queryFn: async () =>
        this.#getJson<Infer<typeof CustomerAbilitiesResponseStruct>>(
          'customers/me/abilities',
        ),
    });
    return response as NeoBankCustomerAbilities;
  }

  /**
   * Saves a US bank account for withdrawals via neobank-proxy
   * `POST /neobank/addresses/fiat` (MoonPay `POST /api/addresses/fiat`). The
   * proxy sets the caller's customer id and only accepts USD by ACH. A refusal
   * throws an {@link HttpError} whose message carries the proxy's `code`.
   *
   * @param body - MoonPay `RegisterFiatAddressRequest` payload.
   * @param options - Optional idempotency key.
   * @returns The saved bank account, `RegistrationPending` until accepted.
   */
  async registerFiatAddress(
    body: Record<string, unknown>,
    options: NeoBankRequestOptions = {},
  ): Promise<NeoBankFiatAddress> {
    const response = await this.executeMutation({
      mutationKey: [`${this.name}:registerFiatAddress`],
      responseStruct: PayoutAddressStruct,
      mutationFn: async () =>
        await this.#postJson<Infer<typeof PayoutAddressStruct>>(
          'addresses/fiat',
          body,
          options,
        ),
    });
    return response;
  }

  /**
   * Lists the caller's saved US bank accounts via neobank-proxy
   * `GET /neobank/addresses/fiat`. A 404 means there is no customer yet and
   * resolves `[]`.
   *
   * @returns Every saved bank account, unmodified.
   */
  async getFiatAddresses(): Promise<NeoBankFiatAddress[]> {
    return await this.#fetchPayoutAddresses(
      'getFiatAddresses',
      'addresses/fiat',
    );
  }

  /**
   * Lists the caller's saved Pix keys via neobank-proxy
   * `GET /neobank/addresses/pix`. A 404 means there is no customer yet and
   * resolves `[]`.
   *
   * @returns Every saved Pix key, unmodified.
   */
  async getPixAddresses(): Promise<NeoBankPixAddress[]> {
    return await this.#fetchPayoutAddresses('getPixAddresses', 'addresses/pix');
  }

  /**
   * Looks up the holder and bank of a Pix key via neobank-proxy
   * `POST /neobank/pix-key-info`, without saving it. Lookups are limited per
   * customer, so this is never retried, and the key stays out of URLs and the
   * query cache. A refusal throws an {@link HttpError} whose message carries
   * the proxy's `code` (e.g. `PIX_KEY_NOT_FOUND`).
   *
   * @param params - The key to look up.
   * @param params.pixKeyType - Pix key type.
   * @param params.pixKey - The key as the user entered it.
   * @returns The key's holder name and bank.
   */
  async lookUpPixKey({
    pixKeyType,
    pixKey,
  }: LookUpPixKeyParams): Promise<NeoBankPixKeyInfo> {
    const response = await this.executeMutation({
      mutationKey: [`${this.name}:lookUpPixKey`],
      responseStruct: PixKeyInfoResponseStruct,
      mutationFn: async () =>
        await this.#postJson<Infer<typeof PixKeyInfoResponseStruct>>(
          'pix-key-info',
          { pix_key_type: pixKeyType, pix_key: pixKey },
          {},
        ),
    });
    return response;
  }

  /**
   * Reads how much the caller may still withdraw via neobank-proxy
   * `GET /neobank/spending-limit`.
   *
   * @returns The withdrawal limit, in the currency MoonPay enforces it in.
   */
  async getWithdrawalLimit(): Promise<NeoBankWithdrawalLimit> {
    const response = await this.fetchQuery({
      queryKey: [`${this.name}:getWithdrawalLimit`],
      staleTime: 0,
      gcTime: 0,
      responseStruct: WithdrawalLimitResponseStruct,
      queryFn: async () =>
        await this.#getJson<Infer<typeof WithdrawalLimitResponseStruct>>(
          'spending-limit',
        ),
    });
    return response;
  }

  /**
   * Estimates a withdrawal from mUSD on Monad via neobank-proxy
   * `GET /neobank/autoramps/quotes-preview`. A refusal throws an
   * {@link HttpError} whose message carries the proxy's `code` (e.g.
   * `AMOUNT_TOO_LOW`).
   *
   * @param params - Payout currency and exactly one amount.
   * @returns The estimate: amounts, rate and fees.
   */
  async getWithdrawalQuotePreview(
    params: GetWithdrawalQuotePreviewParams,
  ): Promise<NeoBankWithdrawalQuotePreview> {
    const query: NeoBankQueryParams = {
      destination_currency_code: params.destinationCurrency,
      amount_in: params.amountIn,
      amount_out: params.amountOut,
      is_third_party: params.isThirdParty,
    };
    const response = await this.fetchQuery({
      queryKey: [
        `${this.name}:getWithdrawalQuotePreview`,
        toQueryKeyParams(query),
      ],
      staleTime: 0,
      gcTime: 0,
      responseStruct: WithdrawalQuotePreviewResponseStruct,
      queryFn: async () =>
        await this.#getJson<Infer<typeof WithdrawalQuotePreviewResponseStruct>>(
          'autoramps/quotes-preview',
          query,
        ),
    });
    return response;
  }

  /**
   * Checks whether a Monad Money Account address is already registered for the
   * caller's Iron customer.
   *
   * @param params - Address to check.
   * @param params.address - Money Account address.
   * @returns Active, disabled, or absent registration status.
   */
  async getWalletRegistrationStatus({
    address,
  }: GetWalletRegistrationStatusParams): Promise<RegistrationStatus> {
    return await this.#getWalletRegistrationService().getRegistrationStatus({
      address,
      blockchain: 'Monad',
    });
  }

  /**
   * Submits a signed Monad Money Account ownership proof via neobank-proxy
   * `POST /neobank/addresses/crypto/selfhosted`.
   *
   * @param params - Signed ownership proof.
   * @returns Registered wallet record.
   */
  async registerSelfHostedWallet(
    params: RegisterSelfHostedWalletParams,
  ): Promise<RegistrationOutcome> {
    return await this.#getWalletRegistrationService().registerSelfHostedWallet({
      ...params,
      blockchain: 'Monad',
    });
  }
}
