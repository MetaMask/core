/**
 * Local + remote models for MoonPay Enterprise autoramp accounts.
 * Separate from {@link RampsOrder}: autoramps are standing routes; orders are payments.
 */

import type {
  AutorampDepositRailsSummary,
  AutorampDestination,
  AutorampRemoteSnapshot,
} from './autoramp-types.js';
import type { NeoBankCustomerAbilities } from './NeoBankService.js';

export type {
  AutorampDepositRailsSummary,
  AutorampDestination,
  AutorampRemoteSnapshot,
} from './autoramp-types.js';

/**
 * Autoramp lifecycle statuses from MoonPay Enterprise.
 *
 * @see https://dev.enterprise.moonpay.com/autoramp-status
 */
export enum AutorampStatus {
  Created = 'Created',
  Authorized = 'Authorized',
  EditPending = 'EditPending',
  DepositAccountAdded = 'DepositAccountAdded',
  Approved = 'Approved',
  Rejected = 'Rejected',
  Cancelled = 'Cancelled',
}

/**
 * Local controller representation of an autoramp account.
 */
export type AutorampAccount = {
  /** MoonPay autoramp id. */
  id: string;
  /** MoonPay customer id. */
  customerId: string;
  /** Destination wallet address associated with this autoramp. */
  walletAddress: string;
  /** Latest status from MoonPay (source of truth after refresh). */
  status: AutorampStatus;
  /**
   * Status observed before the most recent remote apply.
   * Used for transition UX / analytics (e.g. Authorized → Approved).
   */
  lastSeenStatus: AutorampStatus;
  /**
   * Last status for which the UI already showed a notification.
   * Prevents duplicate toasts across refresh and push.
   */
  notifiedForStatus?: AutorampStatus;
  /** Epoch ms of the last local update from remote or push. */
  updatedAt: number;
  /** Optional non-PII deposit readiness cache. */
  depositRailsSummary?: AutorampDepositRailsSummary;
  /**
   * Source fiat of the route, when the remote named it. Absent when the remote
   * omitted it, including rows persisted before this change; the fiat then
   * falls back to `depositRailsSummary.currency`.
   */
  sourceCurrency?: string;
  /**
   * Token and chain this autoramp delivers to, when the remote named them.
   * Absent when the remote omitted them, including rows persisted before this
   * change.
   */
  destination?: AutorampDestination;
};

/**
 * Controller-facing payload for creating an autoramp.
 *
 * Mirrors the MoonPay `POST /api/autoramps` body that
 * {@link NeoBankService.createAutoramp} forwards opaquely, minus `customer_id`:
 * `RampsController.createAutoramp` still resolves the vendor customer id for its
 * idempotency key, but drops `customer_id` from the body, and neobank-proxy
 * takes the customer from the id-less caller route.
 */
export type CreateAutorampRequest = Record<string, unknown>;

/** Destination of BRL and USD autoramps, and of fiats with no default yet. */
const MUSD_ON_MONAD: AutorampDestination = {
  token: 'mUSD',
  blockchain: 'Monad',
};

/** Destination of EUR autoramps. */
const USDC_ON_MONAD: AutorampDestination = {
  token: 'USDC',
  blockchain: 'Monad',
};

/** Default autoramp destination per source fiat. */
const DEFAULT_AUTORAMP_DESTINATIONS: Readonly<
  Record<string, AutorampDestination>
> = {
  EUR: USDC_ON_MONAD,
  BRL: MUSD_ON_MONAD,
  USD: MUSD_ON_MONAD,
};

/**
 * Default destination of a standing autoramp for a source fiat: USDC on Monad
 * for EUR, mUSD on Monad for BRL, USD and any fiat with no default yet.
 *
 * @param sourceCurrencyCode - Fiat code, case-insensitive.
 * @returns The destination to send in the create body.
 */
export function getDefaultAutorampDestination(
  sourceCurrencyCode: string,
): AutorampDestination {
  return (
    DEFAULT_AUTORAMP_DESTINATIONS[sourceCurrencyCode.toUpperCase()] ??
    MUSD_ON_MONAD
  );
}

/**
 * Reads the source fiat of an autoramp route from a MoonPay `source_currencies`
 * value: the first Fiat entry's code, trimmed and uppercased. Uppercase matches
 * the codes the deposit-rail summary uses, so both read the same way.
 *
 * @param sourceCurrencies - MoonPay `source_currencies` value.
 * @returns The fiat code, or undefined when no Fiat entry carries a code.
 */
export function readAutorampSourceCurrency(
  sourceCurrencies: unknown,
): string | undefined {
  if (!Array.isArray(sourceCurrencies)) {
    return undefined;
  }
  for (const currency of sourceCurrencies) {
    if (currency === null || typeof currency !== 'object') {
      continue;
    }
    const record = currency as { type?: unknown; code?: unknown };
    if (record.type !== 'Fiat' || typeof record.code !== 'string') {
      continue;
    }
    const code = record.code.trim();
    if (code.length > 0) {
      return code.toUpperCase();
    }
  }
  return undefined;
}

/**
 * Reads the destination of an autoramp route from a MoonPay
 * `destination_currency` value. Both the token and the chain are required; the
 * case is preserved because the value is stored as the remote named it.
 *
 * @param destinationCurrency - MoonPay `destination_currency` value.
 * @returns The destination, or undefined when the token or chain is missing.
 */
export function readAutorampDestination(
  destinationCurrency: unknown,
): AutorampDestination | undefined {
  if (destinationCurrency === null || typeof destinationCurrency !== 'object') {
    return undefined;
  }
  const { token, blockchain } = destinationCurrency as {
    token?: unknown;
    blockchain?: unknown;
  };
  if (typeof token !== 'string' || typeof blockchain !== 'string') {
    return undefined;
  }
  const trimmedToken = token.trim();
  const trimmedBlockchain = blockchain.trim();
  if (trimmedToken.length === 0 || trimmedBlockchain.length === 0) {
    return undefined;
  }
  return { token: trimmedToken, blockchain: trimmedBlockchain };
}

/**
 * Normalises a stored or requested fiat code for comparison.
 *
 * @param code - Fiat code.
 * @returns Lowercased code, or undefined when missing or blank.
 */
function normalizeRouteFiat(code: string | undefined): string | undefined {
  const normalized = code?.trim().toLowerCase();
  return normalized?.length ? normalized : undefined;
}

/**
 * Normalises a stored or requested destination for comparison.
 *
 * @param destination - Token and chain.
 * @returns Lowercased token and chain, or undefined unless both are present.
 */
function normalizeRouteDestination(
  destination: AutorampDestination | undefined,
): { token: string; blockchain: string } | undefined {
  const token = destination?.token.trim().toLowerCase();
  const blockchain = destination?.blockchain.trim().toLowerCase();
  return token && blockchain ? { token, blockchain } : undefined;
}

/**
 * Whether a stored autoramp serves a requested route. The route identity is the
 * `(fiat, destination)` pair, and an unknown value matches: a missing stored
 * value (a row persisted before the cursor carried the route) and a missing
 * requested value both match anything.
 *
 * @param stored - Stored route fields, e.g. an {@link AutorampAccount}.
 * @param requested - Route the caller asked for.
 * @returns Whether the stored route can serve the request.
 */
export function autorampRouteMatches(
  stored: Pick<
    AutorampAccount,
    'sourceCurrency' | 'destination' | 'depositRailsSummary'
  >,
  requested: Pick<AutorampAccount, 'sourceCurrency' | 'destination'>,
): boolean {
  const storedFiat = normalizeRouteFiat(
    stored.sourceCurrency ?? stored.depositRailsSummary?.currency,
  );
  const requestedFiat = normalizeRouteFiat(requested.sourceCurrency);
  if (storedFiat && requestedFiat && storedFiat !== requestedFiat) {
    return false;
  }

  const storedDestination = normalizeRouteDestination(stored.destination);
  const requestedDestination = normalizeRouteDestination(requested.destination);
  if (
    storedDestination &&
    requestedDestination &&
    (storedDestination.token !== requestedDestination.token ||
      storedDestination.blockchain !== requestedDestination.blockchain)
  ) {
    return false;
  }

  return true;
}

/**
 * Formats a route for the conflict message. The fiat is named, the destination
 * is named only when it is known.
 *
 * @param route - Stored or requested route.
 * @returns Human-readable route.
 */
function formatAutorampRoute(
  route: Pick<AutorampAccount, 'sourceCurrency' | 'destination'>,
): string {
  const storedFiat = route.sourceCurrency?.trim().toUpperCase();
  const fiat = storedFiat?.length ? storedFiat : 'an unknown fiat';
  const destination = readAutorampDestination(route.destination);
  return `${fiat} to ${
    destination
      ? `${destination.token} on ${destination.blockchain}`
      : 'an unknown destination'
  }`;
}

/**
 * A create rejected with 409 because the customer already has an open autoramp
 * on a different route. Carries both routes so the client can tell the user
 * which token the stored route funds.
 */
export class AutorampDestinationConflictError extends Error {
  /**
   * Id of the open stored autoramp whose route differs from the request. The
   * proxy refuses a second open route per wallet, so one of these blocked the
   * create; a requested-fiat match is preferred when several differ.
   */
  readonly existingAutorampId: string;

  /** Route of the stored autoramp, as far as the cursor knows it. */
  readonly existing: Pick<AutorampAccount, 'sourceCurrency' | 'destination'>;

  /** Route the rejected create asked for. */
  readonly requested: Pick<AutorampAccount, 'sourceCurrency' | 'destination'>;

  constructor(options: {
    existingAutorampId: string;
    existing: Pick<AutorampAccount, 'sourceCurrency' | 'destination'>;
    requested: Pick<AutorampAccount, 'sourceCurrency' | 'destination'>;
  }) {
    super(
      `Autoramp creation returned HTTP 409 (already exists): autoramp ${options.existingAutorampId} is ${formatAutorampRoute(
        options.existing,
      )}, but the request is ${formatAutorampRoute(options.requested)}.`,
    );
    this.name = 'AutorampDestinationConflictError';
    this.existingAutorampId = options.existingAutorampId;
    this.existing = options.existing;
    this.requested = options.requested;
  }
}

/**
 * Standing fiat → destination autoramp for a Money Account on Monad.
 *
 * `customer_id` is not set: neobank-proxy takes the customer from the caller
 * route, and {@link RampsController.createAutoramp} drops the field from the
 * body.
 * The fiat code is required: this helper does not default to BRL.
 *
 * The body does not set `source_is_third_party`: neobank-proxy overwrites it
 * on every market create, choosing per customer from the eligible rails.
 *
 * @param walletAddress - Money Account address that receives the token.
 * @param sourceCurrencyCode - Fiat code placed in `source_currencies[0].code`.
 * @param destination - Destination token and chain. Defaults to the
 * destination {@link getDefaultAutorampDestination} returns for the fiat.
 * @returns MoonPay `POST /autoramps` market body.
 */
export function buildAutorampRequest(
  walletAddress: string,
  sourceCurrencyCode: string,
  destination: AutorampDestination = getDefaultAutorampDestination(
    sourceCurrencyCode,
  ),
): CreateAutorampRequest {
  return {
    source_currencies: [{ type: 'Fiat', code: sourceCurrencyCode }],
    destination_currency: { type: 'Crypto', ...destination },
    recipient_account: {
      type: 'Crypto',
      chain: destination.blockchain,
      address: walletAddress,
    },
  };
}

/**
 * Standing fiat → mUSD autoramp for a Money Account on Monad.
 *
 * @deprecated Use {@link buildAutorampRequest}; it picks USDC on Monad for
 * EUR. This wrapper stays mUSD for every fiat.
 *
 * @param walletAddress - Money Account address that receives mUSD.
 * @param sourceCurrencyCode - Fiat code placed in `source_currencies[0].code`.
 * @returns MoonPay `POST /autoramps` market body.
 */
export function buildMusdAutorampRequest(
  walletAddress: string,
  sourceCurrencyCode: string,
): CreateAutorampRequest {
  return buildAutorampRequest(walletAddress, sourceCurrencyCode, MUSD_ON_MONAD);
}

/**
 * Standing BRL → mUSD autoramp for a Money Account on Monad.
 *
 * `customer_id` is not set; see {@link buildAutorampRequest}.
 *
 * @param walletAddress - Money Account address that receives mUSD.
 * @returns MoonPay `POST /autoramps` market body.
 */
export function buildBrazilAutorampRequest(
  walletAddress: string,
): CreateAutorampRequest {
  return buildAutorampRequest(walletAddress, 'BRL');
}

/**
 * Standing BRL → mUSD autoramp for a Money Account on Monad.
 *
 * @deprecated Use {@link buildBrazilAutorampRequest}.
 *
 * @param walletAddress - Money Account address that receives mUSD.
 * @returns MoonPay `POST /autoramps` market body.
 */
export function buildBrazilMusdAutorampRequest(
  walletAddress: string,
): CreateAutorampRequest {
  return buildBrazilAutorampRequest(walletAddress);
}

/**
 * Whether the customer may onramp into a destination. MoonPay lists in
 * `currencies` only what the customer's jurisdiction allows, and rejects a
 * create for anything else. Fails open when `currencies` is missing.
 *
 * @param abilities - Customer abilities.
 * @param destination - Token and chain the autoramp delivers to.
 * @returns False only when `currencies` lacks the destination with `Onramp`.
 */
export function isAutorampDestinationAvailable(
  abilities: NeoBankCustomerAbilities,
  destination: AutorampDestination,
): boolean {
  const { currencies } = abilities as { currencies?: unknown };
  if (!Array.isArray(currencies)) {
    return true;
  }
  return (currencies as NeoBankCustomerAbilities['currencies']).some(
    ({ currency, flows }) =>
      currency?.type === 'Crypto' &&
      currency.token?.toLowerCase() === destination.token.toLowerCase() &&
      currency.blockchain?.toLowerCase() ===
        destination.blockchain.toLowerCase() &&
      Array.isArray(flows) &&
      flows.includes('Onramp'),
  );
}

/**
 * A create rejected because the destination token is not available in the
 * customer's jurisdiction: neobank-proxy's error code, or MoonPay's own text
 * when the proxy forwards the body as is.
 */
const TOKEN_UNAVAILABLE_IN_JURISDICTION =
  /token_unavailable_in_jurisdiction|not available in the jurisdiction/iu;

/**
 * Whether a failed create was rejected because the destination token is not
 * available in the customer's jurisdiction. The response body is only carried
 * in the error message, so this matches it there.
 *
 * @param error - Error thrown by `RampsController.createAutoramp`.
 * @returns True when the error message carries the jurisdiction rejection.
 */
export function isTokenUnavailableInJurisdictionError(error: unknown): boolean {
  return (
    error instanceof Error &&
    TOKEN_UNAVAILABLE_IN_JURISDICTION.test(error.message)
  );
}

/**
 * Deposit rails MoonPay needs Active before it accepts a
 * {@link buildAutorampRequest} create, keyed by fiat code. The rails belong to
 * the fiat, not the destination. neobank-proxy normally sends creates as
 * third-party, so that rail is required too. EUR is the exception: the proxy
 * falls back to a first-party autoramp when `sepa_thirdparty` is not Active,
 * so only the base rail is required.
 */
const AUTORAMP_REQUIRED_DEPOSIT_RAILS: Readonly<
  Record<string, readonly string[]>
> = {
  BRL: ['pix', 'pix_thirdparty'],
  USD: ['ach', 'ach_thirdparty'],
  EUR: ['sepa'],
};

const BLOCKED_ABILITY_STATUSES: ReadonlySet<string> = new Set([
  'Unavailable',
  'Blocked',
]);

/**
 * Whether a fiat → destination autoramp can be created now.
 *
 * - `active`: every required rail is Active, or the fiat has none, and the
 * destination is available to the customer.
 * - `pending`: a required rail is not Active yet (Pending, Maintenance or
 * missing), so MoonPay would reject the create for now.
 * - `blocked`: a required rail is Unavailable or Blocked.
 * - `unavailable`: the rails are ready, but the destination is not available
 * to the customer's jurisdiction (missing from abilities `currencies`, or
 * without `Onramp`), so MoonPay would reject the create. It follows the
 * customer's KYC region, so an immediate retry does not help, but a later
 * check passes once MoonPay offers the token to that customer.
 */
export type AutorampDepositRailReadiness =
  | 'active'
  | 'pending'
  | 'blocked'
  | 'unavailable';

/**
 * @deprecated Use {@link AutorampDepositRailReadiness}.
 */
export type MusdAutorampDepositRailReadiness = AutorampDepositRailReadiness;

/**
 * Reads whether a fiat → destination autoramp can be created from the
 * customer's abilities: the deposit rails first, then the destination token.
 * The token is only checked once the rails are ready, so a customer whose
 * rails are still settling keeps waiting instead of failing on a partial
 * `currencies`.
 *
 * @param abilities - Customer abilities, e.g. `vbaCustomerAbilities`.
 * @param sourceCurrencyCode - Fiat code passed to
 * {@link buildAutorampRequest}.
 * @param destination - Destination token and chain. Defaults to the
 * destination {@link getDefaultAutorampDestination} returns for the fiat.
 * @returns The autoramp readiness.
 */
export function getAutorampDepositRailReadiness(
  abilities: NeoBankCustomerAbilities,
  sourceCurrencyCode: string,
  destination: AutorampDestination = getDefaultAutorampDestination(
    sourceCurrencyCode,
  ),
): AutorampDepositRailReadiness {
  const railReadiness = getDepositRailReadiness(abilities, sourceCurrencyCode);
  if (
    railReadiness === 'active' &&
    !isAutorampDestinationAvailable(abilities, destination)
  ) {
    return 'unavailable';
  }
  return railReadiness;
}

/**
 * Reads whether a fiat → mUSD autoramp can be created.
 *
 * @deprecated Use {@link getAutorampDepositRailReadiness}; it picks USDC on
 * Monad for EUR. This wrapper keeps checking mUSD for every fiat.
 *
 * @param abilities - Customer abilities.
 * @param sourceCurrencyCode - Fiat code.
 * @returns The autoramp readiness.
 */
export function getMusdAutorampDepositRailReadiness(
  abilities: NeoBankCustomerAbilities,
  sourceCurrencyCode: string,
): AutorampDepositRailReadiness {
  return getAutorampDepositRailReadiness(
    abilities,
    sourceCurrencyCode,
    MUSD_ON_MONAD,
  );
}

/**
 * Reads the deposit rail readiness, before the destination check.
 *
 * @param abilities - Customer abilities.
 * @param sourceCurrencyCode - Fiat code passed to
 * {@link buildAutorampRequest}.
 * @returns The rail readiness.
 */
function getDepositRailReadiness(
  abilities: NeoBankCustomerAbilities,
  sourceCurrencyCode: string,
): Exclude<AutorampDepositRailReadiness, 'unavailable'> {
  const code = sourceCurrencyCode.toUpperCase();
  const rails = AUTORAMP_REQUIRED_DEPOSIT_RAILS[code];
  if (!rails) {
    return 'active';
  }
  const currencyRails = abilities.fiat_deposit[code.toLowerCase()] ?? {};
  const statuses = rails.map((rail) => currencyRails[rail]);
  if (
    statuses.some(
      (status) => status !== undefined && BLOCKED_ABILITY_STATUSES.has(status),
    )
  ) {
    return 'blocked';
  }
  return statuses.every((status) => status === 'Active') ? 'active' : 'pending';
}

/**
 * Result of applying a remote autoramp snapshot onto local state.
 */
export type ApplyAutorampRemoteStatusResult = {
  account: AutorampAccount;
  previousStatus: AutorampStatus;
  statusChanged: boolean;
  /** True when status changed and UI has not yet notified for the new status. */
  shouldNotify: boolean;
};

/**
 * Terminal autoramp statuses — no further lifecycle progress expected.
 */
export const TERMINAL_AUTORAMP_STATUSES: ReadonlySet<AutorampStatus> = new Set([
  AutorampStatus.Rejected,
  AutorampStatus.Cancelled,
]);

/**
 * Statuses that commonly warrant user-visible transition UX (toast / banner).
 */
export const NOTABLE_AUTORAMP_STATUSES: ReadonlySet<AutorampStatus> = new Set([
  AutorampStatus.Approved,
  AutorampStatus.Rejected,
  AutorampStatus.Cancelled,
]);

/**
 * Whether an autoramp status is terminal.
 *
 * @param status - Status to test.
 * @returns Whether the status is terminal.
 */
export function isTerminalAutorampStatus(status: AutorampStatus): boolean {
  return TERMINAL_AUTORAMP_STATUSES.has(status);
}

/**
 * Normalize a remote status string into {@link AutorampStatus}.
 * Unknown values fall back to {@link AutorampStatus.Created}.
 *
 * @param status - Remote status string.
 * @returns A known {@link AutorampStatus}.
 */
export function normalizeAutorampStatus(
  status: AutorampStatus | string,
): AutorampStatus {
  if (Object.values(AutorampStatus).includes(status as AutorampStatus)) {
    return status as AutorampStatus;
  }
  return AutorampStatus.Created;
}

/**
 * Build a new local autoramp account from create/response fields.
 *
 * @param input - Required identity + status fields.
 * @param input.id - MoonPay autoramp id.
 * @param input.customerId - MoonPay customer id.
 * @param input.walletAddress - Destination wallet address.
 * @param input.status - Optional remote status (defaults to Authorized).
 * @param input.depositRailsSummary - Optional non-PII deposit readiness cache.
 * @param input.sourceCurrency - Optional source fiat of the route.
 * @param input.destination - Optional destination token and chain.
 * @param input.updatedAt - Optional epoch ms timestamp (defaults to now).
 * @returns A new {@link AutorampAccount}.
 */
export function createAutorampAccount(input: {
  id: string;
  customerId: string;
  walletAddress: string;
  status?: AutorampStatus | string;
  depositRailsSummary?: AutorampDepositRailsSummary;
  sourceCurrency?: string;
  destination?: AutorampDestination;
  updatedAt?: number;
}): AutorampAccount {
  const status = normalizeAutorampStatus(
    input.status ?? AutorampStatus.Authorized,
  );
  const sourceCurrency = input.sourceCurrency?.trim();
  const destination = readAutorampDestination(input.destination);
  return {
    id: input.id,
    customerId: input.customerId,
    walletAddress: input.walletAddress,
    status,
    lastSeenStatus: status,
    updatedAt: input.updatedAt ?? Date.now(),
    depositRailsSummary: input.depositRailsSummary,
    ...(sourceCurrency ? { sourceCurrency } : {}),
    ...(destination ? { destination } : {}),
  };
}

/**
 * Keeps a currency the client already learned when a later snapshot omits it.
 * Readiness follows the remote snapshot. A remote currency replaces the local one.
 *
 * @param local - Currency summary already stored for this autoramp.
 * @param remote - Currency summary from the latest GET or push.
 * @returns The summary to store, or undefined when neither side has one.
 */
export function mergeDepositRailsSummary(
  local: AutorampDepositRailsSummary | undefined,
  remote: AutorampDepositRailsSummary | undefined,
): AutorampDepositRailsSummary | undefined {
  if (!remote) {
    return local;
  }
  if (!local) {
    return remote;
  }
  const currency = remote.currency ?? local.currency;
  return {
    ready: remote.ready,
    ...(currency ? { currency } : {}),
  };
}

/**
 * Apply a remote autoramp snapshot onto a local account for transition detection.
 * Pure helper — shared by refresh-on-load and websocket push paths.
 *
 * @param local - Current local account (or null when first upserting from remote).
 * @param remote - Remote snapshot (MoonPay GET or push).
 * @returns Updated account plus change / notify flags.
 */
export function applyAutorampRemoteStatus(
  local: AutorampAccount | null,
  remote: AutorampRemoteSnapshot,
): ApplyAutorampRemoteStatusResult {
  const remoteStatus = normalizeAutorampStatus(remote.status);

  if (!local) {
    const account = createAutorampAccount({
      id: remote.id,
      customerId: remote.customerId ?? '',
      walletAddress: remote.walletAddress ?? '',
      status: remoteStatus,
      depositRailsSummary: remote.depositRailsSummary,
      sourceCurrency: remote.sourceCurrency,
      destination: remote.destination,
    });
    return {
      account,
      previousStatus: remoteStatus,
      statusChanged: false,
      shouldNotify: false,
    };
  }

  const previousStatus = local.status;
  const statusChanged = previousStatus !== remoteStatus;
  const shouldNotify =
    statusChanged &&
    local.notifiedForStatus !== remoteStatus &&
    NOTABLE_AUTORAMP_STATUSES.has(remoteStatus);
  // A blank or missing remote route field means "not supplied": the proxy
  // omits the route on partial pushes, so keep the local value rather than
  // wiping it. Same rule as the identity fields below.
  const remoteSourceCurrency = remote.sourceCurrency?.trim();
  const sourceCurrency =
    remoteSourceCurrency && remoteSourceCurrency.length > 0
      ? remoteSourceCurrency
      : local.sourceCurrency;
  const destination =
    readAutorampDestination(remote.destination) ?? local.destination;

  const account: AutorampAccount = {
    ...local,
    id: remote.id,
    // A blank remote identity field means "not supplied", not "cleared": the
    // proxy omits or empties these on partial status pushes, so keep the local
    // value rather than wiping it.
    customerId:
      remote.customerId !== undefined && remote.customerId.length > 0
        ? remote.customerId
        : local.customerId,
    walletAddress:
      remote.walletAddress !== undefined && remote.walletAddress.length > 0
        ? remote.walletAddress
        : local.walletAddress,
    status: remoteStatus,
    lastSeenStatus: previousStatus,
    updatedAt: Date.now(),
    depositRailsSummary: mergeDepositRailsSummary(
      local.depositRailsSummary,
      remote.depositRailsSummary,
    ),
    ...(sourceCurrency ? { sourceCurrency } : {}),
    ...(destination ? { destination } : {}),
  };

  return {
    account,
    previousStatus,
    statusChanged,
    shouldNotify,
  };
}

/**
 * Mark that the UI has notified for the account's current status.
 *
 * @param account - Account to update.
 * @returns Account with `notifiedForStatus` set to current status.
 */
export function markAutorampNotified(
  account: AutorampAccount,
): AutorampAccount {
  return {
    ...account,
    notifiedForStatus: account.status,
  };
}
