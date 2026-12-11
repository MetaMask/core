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
 * So does a currency printed with the user's own symbol: `kr` for NOK becomes
 * `NOK` for a SEK user. A symbol of its own (`€`, `₺`) is left alone. Cached
 * per locale, currency, user currency and display.
 *
 * @param formatOne - Formats 1 in a currency with a `currencyDisplay`.
 * @param locale - The locale.
 * @param currency - The currency code.
 * @param userCurrency - The user's currency code.
 * @param configDisplay - The formatters' own `currencyDisplay`.
 * @returns The display to use, or undefined to format as usual.
 */
export function getOtherCurrencyDisplay(
  formatOne: FormatOne,
  locale: string,
  currency: string,
  userCurrency: string,
  configDisplay: SymbolDisplay,
): OtherCurrencyDisplay | undefined {
  const code = currency.toUpperCase();
  const userCode = userCurrency.toUpperCase();
  const key = `${locale}_${code}_${userCode}_${configDisplay ?? 'symbol'}`;
  if (displayCache.has(key)) {
    return displayCache.get(key);
  }
  const display = findOtherCurrencyDisplay(
    formatOne,
    code,
    userCode,
    configDisplay,
  );
  displayCache.set(key, display);
  return display;
}

/**
 * Uncached {@link getOtherCurrencyDisplay}.
 *
 * @param formatOne - Formats 1 in a currency with a `currencyDisplay`.
 * @param code - The currency code, in upper case.
 * @param userCode - The user's currency code, in upper case.
 * @param configDisplay - The formatters' own `currencyDisplay`.
 * @returns The display to use, or undefined to format as usual.
 */
function findOtherCurrencyDisplay(
  formatOne: FormatOne,
  code: string,
  userCode: string,
  configDisplay: SymbolDisplay,
): OtherCurrencyDisplay | undefined {
  // Anything else makes Intl throw; the caller already handles that.
  if (!ISO_CURRENCY_CODE.test(code)) {
    return undefined;
  }
  // Read from real output, since Hermes on iOS has no `formatToParts`.
  const readSymbol = (
    currencyDisplay: Intl.NumberFormatOptions['currencyDisplay'],
    currency = code,
  ): string =>
    formatOne(currency, currencyDisplay).replace(NOT_SYMBOL_TEXT, '');

  const explicit = EXPLICIT_CURRENCY_SYMBOLS[code];
  if (explicit === undefined) {
    const symbol = readSymbol(configDisplay);
    const isUserSymbol =
      symbol !== '' &&
      ISO_CURRENCY_CODE.test(userCode) &&
      symbol === readSymbol(configDisplay, userCode);
    return SHARED_SIGNS.has(symbol) || isUserSymbol
      ? { currencyDisplay: 'code' }
      : undefined;
  }
  // `currencyDisplay: 'symbol'` keeps a locale's own explicit form: `$US` in
  // `fr`, `USD` in `es-MX`. Only a bare `$`, which is part of `US$`, is swapped.
  const symbol = readSymbol('symbol');
  // Japanese prints the full-width `￥`, the same sign as the `¥` in `JP¥`.
  const halfWidthSymbol = symbol.replace('￥', '¥');
  return {
    currencyDisplay: 'symbol',
    ...(symbol !== '' &&
    symbol !== explicit &&
    explicit.includes(halfWidthSymbol)
      ? { replacement: { from: symbol, to: explicit } }
      : {}),
  };
}
