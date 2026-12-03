import { formatNumberWithHermesFallbacks } from './intl-fallbacks.js';

const FALLBACK_LOCALE = 'en';

const twoDecimals = {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
};

const oneSignificantDigit = {
  minimumSignificantDigits: 1,
  maximumSignificantDigits: 1,
};

const threeSignificantDigits = {
  minimumSignificantDigits: 3,
  maximumSignificantDigits: 3,
};

const numberFormatCache: Record<string, Intl.NumberFormat> = {};
const dateTimeFormatCache: Record<string, Intl.DateTimeFormat> = {};
const zeroFractionPatternCache: Record<string, RegExp | null> = {};

type Value = number | bigint | `${number}`;

/**
 * Whether whole currency amounts keep their zero decimals (`$28.00`, the
 * default) or drop them (`$28`).
 */
export type TrailingZeroDisplay = 'auto' | 'stripIfInteger';

export type FormatCurrencyOptions = Intl.NumberFormatOptions & {
  trailingZeroDisplay?: TrailingZeroDisplay;
};

type FormattersConfig = {
  locale: string;
  currencyDisplay?: Intl.NumberFormatOptions['currencyDisplay'];
  trailingZeroDisplay?: TrailingZeroDisplay;
};

function getCachedNumberFormat(
  locale: string,
  options: Intl.NumberFormatOptions,
): Intl.NumberFormat {
  const key = `${locale}_${JSON.stringify(options)}`;

  let format = numberFormatCache[key];

  if (format) {
    return format;
  }

  try {
    format = new Intl.NumberFormat(locale, options);
  } catch (error) {
    if (error instanceof RangeError) {
      format = new Intl.NumberFormat(locale, twoDecimals);
    } else {
      throw error;
    }
  }

  numberFormatCache[key] = format;
  return format;
}

function getCachedDateTimeFormat(
  locale: string,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  const key = `${locale}_${JSON.stringify(options)}`;
  if (!dateTimeFormatCache[key]) {
    dateTimeFormatCache[key] = new Intl.DateTimeFormat(locale, options);
  }
  return dateTimeFormatCache[key];
}

/**
 * Get the smallest amount a currency shows, such as 0.01 for USD or 1 for JPY.
 *
 * @param config - The formatters config.
 * @param currency - The ISO 4217 currency code.
 * @returns The smallest shown amount. Unknown codes use 0.01.
 */
function getSmallestCurrencyUnit(
  config: FormattersConfig,
  currency: Intl.NumberFormatOptions['currency'],
): number {
  const { maximumFractionDigits = 2 } = getCachedNumberFormat(config.locale, {
    style: 'currency',
    currency,
  }).resolvedOptions();
  return 10 ** -maximumFractionDigits;
}

/**
 * Put `<` between the sign and the number, so `-$0.01` becomes `-<$0.01`.
 *
 * @param signed - The threshold formatted with its sign.
 * @param unsigned - The same threshold formatted without a sign.
 * @returns The threshold with `<` after the sign. When the sign is not a
 * prefix (for example `€ -0,01`), `<` goes in front of everything.
 */
function withLessThan(signed: string, unsigned: string): string {
  const numberStart = signed.length - unsigned.length;
  if (numberStart > 0 && signed.endsWith(unsigned)) {
    return `${signed.slice(0, numberStart)}<${unsigned}`;
  }
  return `<${signed}`;
}

/**
 * Escape text for use inside a regular expression.
 *
 * @param text - The text to escape.
 * @returns The escaped text.
 */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/**
 * Get a pattern for a decimal separator followed only by zeros, such as `.00`
 * in `$28.00`, `,00` in `28,00 €` or `٫٠٠` in `٢٨٫٠٠ US$`.
 *
 * @param locale - The locale.
 * @param numberingSystem - The digits the call asks for, such as `arab`.
 * @returns The pattern, or `null` when the locale's currency output shows no
 * decimal separator or digits to build it from.
 */
function getZeroFractionPattern(
  locale: string,
  numberingSystem?: string,
): RegExp | null {
  const key = `${locale}|${numberingSystem ?? ''}`;
  if (zeroFractionPatternCache[key] === undefined) {
    const format = getCachedNumberFormat(locale, {
      style: 'currency',
      currency: 'USD',
      ...(numberingSystem ? { numberingSystem } : {}),
    });
    // Read the digits from real output, since some scripts, such as Chinese
    // `hanidec` (二八.〇〇), are not Unicode decimal digits.
    const outputs = Array.from({ length: 10 }, (_, digit) =>
      Array.from(format.format(digit)),
    );
    const digitIndex = outputs[0].findIndex(
      (character, index) => character !== outputs[1][index],
    );
    const digits = outputs.map((characters) => characters[digitIndex]);
    const separator = outputs[0][digitIndex + 1];
    const zero = digits[0];
    zeroFractionPatternCache[key] =
      digitIndex >= 0 &&
      separator &&
      !digits.includes(separator) &&
      digits.includes(outputs[0][digitIndex + 2])
        ? new RegExp(
            `${escapeRegExp(separator)}(?:${escapeRegExp(zero)})+(?!${digits.map(escapeRegExp).join('|')})`,
            'u',
          )
        : null;
  }
  return zeroFractionPatternCache[key];
}

function formatNumber(
  config: FormattersConfig,
  value: Value,
  options: Intl.NumberFormatOptions = {},
): string {
  if (!Number.isFinite(Number(value))) {
    return '';
  }

  return formatNumberWithHermesFallbacks(
    getCachedNumberFormat,
    config.locale,
    options,
    value,
  );
}

function formatCurrency(
  config: FormattersConfig,
  value: Value,
  currency: Intl.NumberFormatOptions['currency'],
  options: FormatCurrencyOptions = {},
): string {
  if (!Number.isFinite(Number(value))) {
    return '';
  }

  // Hermes ignores `trailingZeroDisplay`, so it is handled here, not by `Intl`.
  const { trailingZeroDisplay = config.trailingZeroDisplay, ...intlOptions } =
    options;
  const formatOptions: Intl.NumberFormatOptions = {
    style: 'currency',
    currency,
    ...(config.currencyDisplay
      ? { currencyDisplay: config.currencyDisplay }
      : {}),
    ...intlOptions,
  };

  const formatted = formatNumberWithHermesFallbacks(
    getCachedNumberFormat,
    config.locale,
    formatOptions,
    value,
  );

  const zeroFraction = getZeroFractionPattern(
    config.locale,
    formatOptions.numberingSystem,
  );
  if (
    trailingZeroDisplay !== 'stripIfInteger' ||
    !zeroFraction?.test(formatted)
  ) {
    return formatted;
  }

  // Native compact output picks the plural from the value rounded to the shown
  // decimals, so 1000.5 keeps `1 тыс. дирхама` while 1001 gets `дирхам`.
  const shownDecimals = Math.max(
    formatOptions.minimumFractionDigits ?? 0,
    formatOptions.maximumFractionDigits ?? 0,
  );
  const roundedToShown = formatNumberWithHermesFallbacks(
    getCachedNumberFormat,
    'en',
    {
      useGrouping: false,
      minimumFractionDigits: shownDecimals,
      maximumFractionDigits: shownDecimals,
    },
    value,
  );
  if (
    formatOptions.notation === 'compact' &&
    !Number.isInteger(Number(roundedToShown))
  ) {
    return formatted.replace(zeroFraction, '');
  }

  // Format again so plural currency names agree with the whole number. The
  // rounding options would now act on whole units, so the value is rounded to
  // its step here instead ($287.60 in $5 steps is $290).
  const {
    minimumSignificantDigits,
    maximumSignificantDigits,
    roundingIncrement,
    roundingPriority,
    ...wholeOptions
  }: Intl.NumberFormatOptions & {
    roundingIncrement?: number;
    roundingPriority?: string;
  } = formatOptions;
  const { maximumFractionDigits = 0 } = getCachedNumberFormat(
    config.locale,
    formatOptions,
  ).resolvedOptions();
  const step =
    roundingIncrement === undefined
      ? undefined
      : roundingIncrement * 10 ** -maximumFractionDigits;
  const whole = formatNumberWithHermesFallbacks(
    getCachedNumberFormat,
    config.locale,
    { ...wholeOptions, minimumFractionDigits: 0, maximumFractionDigits: 0 },
    step ? Math.round(Number(value) / step) * step : value,
  );
  // An invalid currency code falls back to 2 decimals on both passes.
  return whole.replace(zeroFraction, '');
}

function formatCurrencyCompact(
  config: FormattersConfig,
  value: Value,
  currency: Intl.NumberFormatOptions['currency'],
): string {
  return formatCurrency(config, value, currency, {
    notation: 'compact',
    ...twoDecimals,
  });
}

function formatCurrencyWithMinThreshold(
  config: FormattersConfig,
  value: Value,
  currency: Intl.NumberFormatOptions['currency'],
): string {
  const number = Number(value);

  if (!Number.isFinite(number)) {
    return '';
  }

  if (number === 0) {
    return formatCurrency(config, 0, currency);
  }

  const minThreshold = getSmallestCurrencyUnit(config, currency);

  if (Math.abs(number) < minThreshold) {
    return withLessThan(
      formatCurrency(config, Math.sign(number) * minThreshold, currency),
      formatCurrency(config, minThreshold, currency),
    );
  }

  return formatCurrency(config, number, currency);
}

function formatCurrencyTokenPrice(
  config: FormattersConfig,
  value: Value,
  currency: Intl.NumberFormatOptions['currency'],
): string {
  const minThreshold = 0.00000001;
  const number = Number(value);
  const absoluteValue = Math.abs(number);

  if (!Number.isFinite(number)) {
    return '';
  }

  if (number === 0) {
    return formatCurrency(config, 0, currency);
  }

  if (absoluteValue < minThreshold) {
    return `<${formatCurrency(config, minThreshold, currency, oneSignificantDigit)}`;
  }

  if (absoluteValue < 1) {
    return formatCurrency(config, number, currency, threeSignificantDigits);
  }

  if (absoluteValue < 1_000_000) {
    return formatCurrency(config, number, currency);
  }

  return formatCurrencyCompact(config, number, currency);
}

function formatToken(
  config: FormattersConfig,
  value: Value,
  symbol: string,
  options: Intl.NumberFormatOptions = {},
): string {
  if (!Number.isFinite(Number(value))) {
    return '';
  }

  const formattedNumber = formatNumberWithHermesFallbacks(
    getCachedNumberFormat,
    config.locale,
    { style: 'decimal', ...options },
    value,
  );

  return `${formattedNumber} ${symbol}`;
}

function formatTokenQuantity(
  config: FormattersConfig,
  value: Value,
  symbol: string,
): string {
  const minThreshold = 0.00001;
  const number = Number(value);
  const absoluteValue = Math.abs(number);

  if (!Number.isFinite(number)) {
    return '';
  }

  if (number === 0) {
    return formatToken(config, 0, symbol);
  }

  if (absoluteValue < minThreshold) {
    return `<${formatToken(config, minThreshold, symbol, oneSignificantDigit)}`;
  }

  if (absoluteValue < 1) {
    return formatToken(config, number, symbol, threeSignificantDigits);
  }

  if (absoluteValue < 1_000_000) {
    return formatToken(config, number, symbol);
  }

  return formatToken(config, number, symbol, {
    notation: 'compact',
    ...twoDecimals,
  });
}

// Format token quantity without trailing zeros.
function formatTokenAmount(
  config: FormattersConfig,
  value: Value,
  symbol: string,
): string {
  const minThreshold = 0.00001;
  const number = Number(value);
  const absoluteValue = Math.abs(number);

  if (!Number.isFinite(number)) {
    return '';
  }

  if (number === 0) {
    return formatToken(config, 0, symbol, { maximumFractionDigits: 0 });
  }

  if (absoluteValue < minThreshold) {
    return `<${formatToken(config, minThreshold, symbol, {
      minimumSignificantDigits: 1,
      maximumSignificantDigits: 1,
    })}`;
  }

  if (absoluteValue < 1) {
    return formatToken(config, number, symbol, {
      minimumSignificantDigits: 1,
      maximumSignificantDigits: 4,
    });
  }

  if (absoluteValue < 1_000_000) {
    return formatToken(config, number, symbol, {
      minimumFractionDigits: 0,
      maximumFractionDigits: 4,
    });
  }

  return formatToken(config, number, symbol, {
    notation: 'compact',
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

function formatPercentWithMinThreshold(
  config: FormattersConfig,
  value: Value,
  options: Intl.NumberFormatOptions = {},
): string {
  const minThreshold = 0.0001; // 0.01%
  const number = Number(value);

  if (!Number.isFinite(number)) {
    return '';
  }

  const percentOptions: Intl.NumberFormatOptions = {
    style: 'percent',
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
    ...options,
  };

  if (number !== 0 && Math.abs(number) < minThreshold) {
    return withLessThan(
      formatNumber(config, Math.sign(number) * minThreshold, percentOptions),
      formatNumber(config, minThreshold, {
        ...percentOptions,
        signDisplay: 'never',
      }),
    );
  }

  return formatNumber(config, number, percentOptions);
}

function formatCompact(config: FormattersConfig, value: Value): string {
  return formatNumber(config, value, {
    notation: 'compact',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatDateTime(
  config: FormattersConfig,
  timestamp: string | number,
  options?: Intl.DateTimeFormatOptions,
): string {
  if (!timestamp) {
    return '';
  }
  const date = new Date(timestamp);
  if (isNaN(date.getTime())) {
    return '';
  }
  return getCachedDateTimeFormat(config.locale, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    hour12: true,
    ...options,
  }).format(date);
}

export type Formatters = {
  formatNumber: (value: Value, options?: Intl.NumberFormatOptions) => string;
  formatCurrency: (
    value: Value,
    currency: Intl.NumberFormatOptions['currency'],
    options?: FormatCurrencyOptions,
  ) => string;
  formatCurrencyCompact: (
    value: Value,
    currency: Intl.NumberFormatOptions['currency'],
  ) => string;
  formatCurrencyWithMinThreshold: (
    value: Value,
    currency: Intl.NumberFormatOptions['currency'],
  ) => string;
  formatCurrencyTokenPrice: (
    value: Value,
    currency: Intl.NumberFormatOptions['currency'],
  ) => string;
  formatToken: (
    value: Value,
    symbol: string,
    options?: Intl.NumberFormatOptions,
  ) => string;
  formatTokenQuantity: (value: Value, symbol: string) => string;
  formatTokenAmount: (value: Value, symbol: string) => string;
  formatPercentWithMinThreshold: (
    value: Value,
    options?: Intl.NumberFormatOptions,
  ) => string;
  formatCompact: (value: Value) => string;
  formatDateTime: (
    timestamp: string | number,
    options?: Intl.DateTimeFormatOptions,
  ) => string;
};

export function createFormatters({
  locale = FALLBACK_LOCALE,
  currencyDisplay,
  trailingZeroDisplay,
}: {
  locale?: string;
  currencyDisplay?: Intl.NumberFormatOptions['currencyDisplay'];
  trailingZeroDisplay?: TrailingZeroDisplay;
}): Formatters {
  const config = { locale, currencyDisplay, trailingZeroDisplay };
  return {
    formatNumber: formatNumber.bind(null, config),
    formatCurrency: formatCurrency.bind(null, config),
    formatCurrencyCompact: formatCurrencyCompact.bind(null, config),
    formatCurrencyWithMinThreshold: formatCurrencyWithMinThreshold.bind(
      null,
      config,
    ),
    formatCurrencyTokenPrice: formatCurrencyTokenPrice.bind(null, config),
    formatToken: formatToken.bind(null, config),
    formatTokenQuantity: formatTokenQuantity.bind(null, config),
    formatTokenAmount: formatTokenAmount.bind(null, config),
    formatPercentWithMinThreshold: formatPercentWithMinThreshold.bind(
      null,
      config,
    ),
    formatCompact: formatCompact.bind(null, config),
    formatDateTime: formatDateTime.bind(null, config),
  };
}

export type { Value as FormatterValue };
