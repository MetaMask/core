/** Lighter expresses wire margin fractions in hundredths of a percent. */
export const LIGHTER_MARGIN_FRACTION_SCALE = 10_000;

/**
 * Convert requested leverage to the initial margin fraction used by UpdateLeverage.
 *
 * @param leverage - Requested leverage.
 * @returns The wire fraction in hundredths of a percent.
 */
export function toLighterInitialMarginFraction(leverage: number): number {
  return Math.round(LIGHTER_MARGIN_FRACTION_SCALE / leverage);
}
