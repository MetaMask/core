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

/**
 * Resolve the UpdateLeverage intent for placement without a mode override.
 *
 * @param requested - Requested leverage.
 * @param held - Displayed leverage derived from the live position.
 * @returns The new wire fraction, or null to keep the exact live setting.
 */
export function resolveLighterLeverageUpdate(
  requested: number,
  held: number | undefined,
): number | null {
  return held !== undefined && Math.abs(held - requested) < 0.5
    ? null
    : toLighterInitialMarginFraction(requested);
}
