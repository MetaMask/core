import type { PerpsErrorCode } from '../perpsErrorCodes.js';
import type { PerpsProviderType } from './provider.js';

/**
 * Per-venue exchange account registration status stored in controller state.
 *
 * Topic module for `PerpsControllerState.exchangeAccountStatuses`: clients
 * read a venue's registration state through plain Redux selectors instead of
 * driving imperative RPC lookups with client-side retry loops. State is
 * non-persisted and scoped to the selected wallet and network; the controller
 * clears it on account switch, network change, and provider reset.
 */

/** The selected wallet's venue registration and, when applicable, master index. */
export type ExchangeAccountStatus =
  | { registered: true; accountIndex?: number }
  | { registered: false };

/**
 * Per-venue account registration status.
 *
 * - `loading`: a read for this wallet is in flight.
 * - `ready`: the venue answered; `registered` distinguishes a confirmed
 *   unregistered account from a confirmed registration, and `accountIndex`
 *   is present when the venue reported one.
 * - `error`: the read failed; `error` holds a stable code for client copy.
 *
 * Every branch carries the `accountAddress` the read was issued for, so
 * clients can drop entries belonging to another wallet.
 */
export type ExchangeAccountStatusState =
  | { status: 'loading'; accountAddress: string }
  | (ExchangeAccountStatus & {
      status: 'ready';
      accountAddress: string;
      updatedAt: number;
    })
  | { status: 'error'; accountAddress: string; error: PerpsErrorCode };

/** Selects which registered venue to refresh for the selected wallet. */
export type RefreshVenueAccountParams = { providerId: PerpsProviderType };

/** Outcome of this refresh, independent of any newer state written while it was pending. */
export type RefreshVenueAccountResult =
  | Exclude<ExchangeAccountStatusState, { status: 'loading' }>
  | { status: 'skipped' };
