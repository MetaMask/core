import type { GetNumberFormat } from './intl-fallbacks.js';

/**
 * Currency symbols that name their currency, for currencies whose usual symbol
 * is shared with others (`$`, `¥`). These are the CLDR root symbols, the ones
 * `en-001` prints.
 *
 * `currencyDisplay: 'symbol'` already prints these in many locales (`US$` in
 * `es` or `en-CA`), but not where the locale treats the bare symbol as clear
 * enough: `$` for USD in `en` and `de`, `¥` for JPY in `en`.
 */
export const EXPLICIT_CURRENCY_SYMBOLS: Readonly<Record<string, string>> = {
  AUD: 'A$',
  CAD: 'CA$',
  CNY: 'CN¥',
  HKD: 'HK$',
  JPY: 'JP¥',
  MXN: 'MX$',
  NZD: 'NZ$',
  TWD: 'NT$',
  USD: 'US$',
  XCD: 'EC$',
};

type SymbolReplacement = {
  from: string;
  to: string;
};

const NOT_SYMBOL_TEXT = /[\p{Nd}\p{Z}\s.,'’٬٫؜‎‏+\-−()]/gu;

const replacementCache: Record<string, SymbolReplacement | undefined> = {};

/**
 * Check whether two currency codes name the same currency, in any letter case.
 *
 * @param first - A currency code.
 * @param second - Another currency code.
 * @returns True when they match.
 */
export function isSameCurrency(first: string, second: string): boolean {
  return first.toUpperCase() === second.toUpperCase();
}

/**
 * Find the bare symbol a locale prints for a currency, and the explicit symbol
 * to print in its place. Cached per locale and currency.
 *
 * @param getNumberFormat - Returns a cached formatter.
 * @param locale - The locale.
 * @param currency - The ISO 4217 currency code.
 * @returns The symbol to find and its replacement, or undefined when the
 * locale's own symbol already names the currency.
 */
function getExplicitSymbolReplacement(
  getNumberFormat: GetNumberFormat,
  locale: string,
  currency: string,
): SymbolReplacement | undefined {
  const code = currency.toUpperCase();
  const key = `${locale}_${code}`;
  if (key in replacementCache) {
    return replacementCache[key];
  }
  const explicit = EXPLICIT_CURRENCY_SYMBOLS[code];
  // Read from real output, since Hermes on iOS has no `formatToParts`.
  const symbol = explicit
    ? getNumberFormat(locale, {
        style: 'currency',
        currency: code,
        currencyDisplay: 'symbol',
      })
        .format(1)
        .replace(NOT_SYMBOL_TEXT, '')
    : '';
  // `$` is part of `US$`, so it is bare. `$US` (fr) and `USD` (es-MX) are not.
  const replacement =
    symbol !== '' && symbol !== explicit && explicit.includes(symbol)
      ? { from: symbol, to: explicit }
      : undefined;
  replacementCache[key] = replacement;
  return replacement;
}

/**
 * Swap a bare currency symbol in formatted output for one that names the
 * currency, so `$100.00` becomes `US$100.00`.
 *
 * @param getNumberFormat - Returns a cached formatter.
 * @param locale - The locale.
 * @param currency - The ISO 4217 currency code.
 * @param formatted - Output formatted with `currencyDisplay: 'symbol'`.
 * @returns The output with an explicit symbol.
 */
export function withExplicitCurrencySymbol(
  getNumberFormat: GetNumberFormat,
  locale: string,
  currency: string,
  formatted: string,
): string {
  const replacement = getExplicitSymbolReplacement(
    getNumberFormat,
    locale,
    currency,
  );
  return replacement
    ? formatted.replace(replacement.from, replacement.to)
    : formatted;
}
