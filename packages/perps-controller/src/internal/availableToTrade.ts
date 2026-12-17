const unavailableErrors = new WeakSet<Error>();

/**
 * Error for an available-to-trade subscriber whose provider or route cannot
 * report the value. Clients fall back to the order venue's spendable balance.
 *
 * @returns The error passed to `onError`.
 */
export const createAvailableToTradeUnavailableError = (): Error => {
  const error = new Error(
    'Available to trade is unavailable from this provider',
  );
  unavailableErrors.add(error);
  return error;
};

/**
 * Check whether an error indicates that the active provider or route cannot
 * report available to trade.
 *
 * @param error - The subscription error.
 * @returns Whether the provider or route permanently lacks available-to-trade support.
 */
export const isAvailableToTradeUnavailableError = (error: Error): boolean =>
  unavailableErrors.has(error);
