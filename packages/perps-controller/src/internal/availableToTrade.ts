/**
 * Error for an available-to-trade subscriber whose provider or route cannot
 * report the value. Clients fall back to the order venue's spendable balance.
 *
 * @returns The error passed to `onError`.
 */
export const createAvailableToTradeUnavailableError = (): Error =>
  new Error('Available to trade is unavailable from this provider');
