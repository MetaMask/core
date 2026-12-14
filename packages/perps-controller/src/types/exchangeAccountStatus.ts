/**
 * Per-venue exchange account registration status stored in controller state.
 *
 * Topic module for `PerpsControllerState.exchangeAccountStatuses`: clients
 * read a venue's registration state through plain Redux selectors instead of
 * driving imperative RPC lookups with client-side retry loops. State is
 * non-persisted and scoped to the selected wallet and network; the controller
 * clears it on account switch, network change, and provider reset.
 */

/**
 * Per-venue account registration status.
 *
 * - `loading`: a read is in flight (or the venue is still initializing).
 * - `ready`: the venue answered; `registered` distinguishes a confirmed
 *   unregistered account from a confirmed registration, and `accountIndex`
 *   is present when the venue reported one.
 * - `error`: the read failed; `error` carries the failure message.
 *
 * Every branch carries the `accountAddress` the read was issued for, so
 * clients can drop entries belonging to another wallet.
 */
export type ExchangeAccountStatusState =
  | { status: 'loading'; accountAddress: string }
  | {
      status: 'ready';
      accountAddress: string;
      registered: boolean;
      accountIndex?: number;
      updatedAt: number;
    }
  | { status: 'error'; accountAddress: string; error: string };
