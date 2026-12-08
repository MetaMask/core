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

/**
 * How to show an amount in another currency than the user's: the
 * `currencyDisplay` to format with, and a bare symbol to swap afterwards.
 */
export type OtherCurrencyDisplay = {
  currencyDisplay: 'symbol' | 'code';
  replacement?: SymbolReplacement;
};

type SymbolDisplay = Exclude<
  Intl.NumberFormatOptions['currencyDisplay'],
  'code' | 'name'
>;

/**
 * Formats 1 in a currency and returns the output, through the same path real
 * amounts take, so a runtime's gaps show up here too.
 */
type FormatOne = (
  currency: string,
  currencyDisplay: Intl.NumberFormatOptions['currencyDisplay'],
) => string;

// Signs several currencies share. Every symbol in the table above ends in one.
const SHARED_SIGNS: ReadonlySet<string> = new Set(['$', '¥', '￥']);

const ISO_CURRENCY_CODE = /^[A-Z]{3}$/u;

const NOT_SYMBOL_TEXT = /[\p{Nd}\p{Z}\s.,'’٬٫؜‎‏+\-−()]/gu;

const displayCache = new Map<string, OtherCurrencyDisplay | undefined>();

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
 * Work out how to show a currency other than the user's so its symbol cannot
 * be read as another currency. Only currencies whose sign is shared change:
 * `$100.00` becomes `US$100.00`, and a peso printed as `$` becomes `ARS`.
 * A symbol of its own (`€`, `₺`) is left alone. Cached per locale, currency
 * and display.
 *
 * @param formatOne - Formats 1 in a currency with a `currencyDisplay`.
 * @param locale - The locale.
 * @param currency - The currency code.
 * @param configDisplay - The formatters' own `currencyDisplay`.
 * @returns The display to use, or undefined to format as usual.
 */
export function getOtherCurrencyDisplay(
  formatOne: FormatOne,
  locale: string,
  currency: string,
  configDisplay: SymbolDisplay,
): OtherCurrencyDisplay | undefined {
  const code = currency.toUpperCase();
  const key = `${locale}_${code}_${configDisplay ?? 'symbol'}`;
  if (displayCache.has(key)) {
    return displayCache.get(key);
  }
  const display = findOtherCurrencyDisplay(formatOne, code, configDisplay);
  displayCache.set(key, display);
  return display;
}

/**
 * Uncached {@link getOtherCurrencyDisplay}.
 *
 * @param formatOne - Formats 1 in a currency with a `currencyDisplay`.
 * @param code - The currency code, in upper case.
 * @param configDisplay - The formatters' own `currencyDisplay`.
 * @returns The display to use, or undefined to format as usual.
 */
function findOtherCurrencyDisplay(
  formatOne: FormatOne,
  code: string,
  configDisplay: SymbolDisplay,
): OtherCurrencyDisplay | undefined {
  // Anything else makes Intl throw; the caller already handles that.
  if (!ISO_CURRENCY_CODE.test(code)) {
    return undefined;
  }
  // Read from real output, since Hermes on iOS has no `formatToParts`.
  const readSymbol = (
    currencyDisplay: Intl.NumberFormatOptions['currencyDisplay'],
  ): string => formatOne(code, currencyDisplay).replace(NOT_SYMBOL_TEXT, '');

  const explicit = EXPLICIT_CURRENCY_SYMBOLS[code];
  if (explicit === undefined) {
    return SHARED_SIGNS.has(readSymbol(configDisplay))
      ? { currencyDisplay: 'code' }
      : undefined;
  }
  // `currencyDisplay: 'symbol'` keeps a locale's own explicit form: `$US` in
  // `fr`, `USD` in `es-MX`. Only a bare `$`, which is part of `US$`, is swapped.
  const symbol = readSymbol('symbol');
  return {
    currencyDisplay: 'symbol',
    ...(symbol !== '' && symbol !== explicit && explicit.includes(symbol)
      ? { replacement: { from: symbol, to: explicit } }
      : {}),
  };
}
