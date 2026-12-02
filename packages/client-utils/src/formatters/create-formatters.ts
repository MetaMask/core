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

type Value = number | bigint | `${number}`;

type FormattersConfig = {
  locale: string;
  currencyDisplay?: Intl.NumberFormatOptions['currencyDisplay'];
};

/**
 * Presets `formatCurrency` and `formatToken` accept on top of the
 * `Intl.NumberFormat` options. They are removed before calling `Intl`.
 */
type FormatPresets = {
  /**
   * Compact notation, such as `$1.5M` or `2.5K USDC`: up to 2 decimals and no
   * trailing zeros, unless the call sets its own digit options.
   */
  compact?: boolean;
};

export type CurrencyFormatOptions = Intl.NumberFormatOptions &
  FormatPresets & {
    /**
     * Show non-zero amounts below this as `<$0.01` (`-<$0.01` when negative).
     * `true` uses the currency's smallest unit, such as 0.01 for USD or 1 for
     * JPY.
     */
    minThreshold?: number | true;
  };

export type TokenFormatOptions = Intl.NumberFormatOptions &
  FormatPresets & {
    /**
     * Show non-zero amounts below this as `<0.01 USDC` (`-<0.01 USDC` when
     * negative). Tokens have no smallest unit, so pass the threshold itself.
     */
    minThreshold?: number;
  };

const DIGIT_OPTION_KEYS = [
  'minimumFractionDigits',
  'maximumFractionDigits',
  'minimumSignificantDigits',
  'maximumSignificantDigits',
] as const;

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
 * Get how many decimals a currency shows, such as 2 for USD or 0 for JPY.
 *
 * @param config - The formatters config.
 * @param currency - The ISO 4217 currency code.
 * @returns The currency's decimals. Unknown codes use 2.
 */
function getCurrencyFractionDigits(
  config: FormattersConfig,
  currency: Intl.NumberFormatOptions['currency'],
): number {
  const { maximumFractionDigits = 2 } = getCachedNumberFormat(config.locale, {
    style: 'currency',
    currency,
  }).resolvedOptions();
  return maximumFractionDigits;
}

/**
 * Count the decimals a number needs to be written exactly.
 *
 * @param value - A positive number, such as 0.025 or 1e-8.
 * @returns The number of decimals, such as 3 or 8.
 */
function countFractionDigits(value: number): number {
  const [mantissa, exponent = '0'] = String(value).split('e');
  const fraction = mantissa.split('.')[1] ?? '';
  return Math.max(0, fraction.length - Number(exponent));
}

/**
 * Turn the presets into `Intl.NumberFormat` options.
 *
 * @param options - Intl options plus `compact`.
 * @returns Options safe to pass to `Intl.NumberFormat`.
 */
function toIntlOptions(
  options: Intl.NumberFormatOptions & FormatPresets,
): Intl.NumberFormatOptions {
  const { compact, ...intlOptions } = options;
  if (!compact) {
    return intlOptions;
  }
  const hasDigitOptions = DIGIT_OPTION_KEYS.some(
    (key) => intlOptions[key] !== undefined,
  );
  return {
    notation: 'compact',
    // An explicit minimum stops engines on the older Intl spec from throwing
    // when a currency's own decimals (3 for KWD) exceed the maximum.
    ...(hasDigitOptions
      ? {}
      : { minimumFractionDigits: 0, maximumFractionDigits: 2 }),
    ...intlOptions,
  };
}

/**
 * Remove the options that decide notation and digits, so a threshold can be
 * written with its own digits.
 *
 * @param options - Intl options.
 * @returns The options without notation or digit settings.
 */
function withoutDigitOptions(
  options: Intl.NumberFormatOptions,
): Intl.NumberFormatOptions {
  const rest: Intl.NumberFormatOptions = { ...options };
  delete rest.notation;
  for (const key of DIGIT_OPTION_KEYS) {
    delete rest[key];
  }
  return rest;
}

/**
 * Format a non-zero value below a threshold as `<threshold`, keeping the sign
 * in front (`-<$0.01`, `+<$0.01`).
 *
 * @param value - The value being formatted.
 * @param minThreshold - Values below this, other than zero, show the threshold.
 * @param fractionDigits - Decimals to write the threshold with.
 * @param format - Formats a number with the call's options plus overrides.
 * @returns The threshold text, or undefined when the value is not below it.
 */
function formatBelowMinThreshold(
  value: Value,
  minThreshold: number,
  fractionDigits: number,
  format: (number: number, overrides: Intl.NumberFormatOptions) => string,
): string | undefined {
  const number = Number(value);
  if (!(minThreshold > 0) || number === 0 || Math.abs(number) >= minThreshold) {
    return undefined;
  }
  const digits = {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  };
  return withLessThan(
    format(Math.sign(number) * minThreshold, digits),
    format(minThreshold, { ...digits, signDisplay: 'never' }),
  );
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
  options: CurrencyFormatOptions = {},
): string {
  if (!Number.isFinite(Number(value))) {
    return '';
  }

  const { minThreshold, ...presetOptions } = options;
  const intlOptions: Intl.NumberFormatOptions = {
    style: 'currency',
    currency,
    ...(config.currencyDisplay
      ? { currencyDisplay: config.currencyDisplay }
      : {}),
    ...toIntlOptions(presetOptions),
  };
  const format = (
    number: Value,
    formatOptions: Intl.NumberFormatOptions,
  ): string =>
    formatNumberWithHermesFallbacks(
      getCachedNumberFormat,
      config.locale,
      formatOptions,
      number,
    );

  if (minThreshold !== undefined) {
    const currencyDigits = getCurrencyFractionDigits(config, currency);
    const threshold =
      minThreshold === true ? 10 ** -currencyDigits : minThreshold;
    const belowThreshold = formatBelowMinThreshold(
      value,
      threshold,
      Math.max(currencyDigits, countFractionDigits(threshold)),
      (number, overrides) =>
        format(number, { ...withoutDigitOptions(intlOptions), ...overrides }),
    );
    if (belowThreshold !== undefined) {
      return belowThreshold;
    }
  }

  return format(value, intlOptions);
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
  return formatCurrency(config, value, currency, { minThreshold: true });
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
  options: TokenFormatOptions = {},
): string {
  if (!Number.isFinite(Number(value))) {
    return '';
  }

  const { minThreshold, ...presetOptions } = options;
  const intlOptions: Intl.NumberFormatOptions = {
    style: 'decimal',
    ...toIntlOptions(presetOptions),
  };
  const format = (
    number: Value,
    formatOptions: Intl.NumberFormatOptions,
  ): string =>
    `${formatNumberWithHermesFallbacks(
      getCachedNumberFormat,
      config.locale,
      formatOptions,
      number,
    )} ${symbol}`;

  if (minThreshold !== undefined) {
    const belowThreshold = formatBelowMinThreshold(
      value,
      minThreshold,
      countFractionDigits(minThreshold),
      (number, overrides) =>
        format(number, { ...withoutDigitOptions(intlOptions), ...overrides }),
    );
    if (belowThreshold !== undefined) {
      return belowThreshold;
    }
  }

  return format(value, intlOptions);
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
    options?: CurrencyFormatOptions,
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
    options?: TokenFormatOptions,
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
}: {
  locale?: string;
  currencyDisplay?: Intl.NumberFormatOptions['currencyDisplay'];
}): Formatters {
  const config = { locale, currencyDisplay };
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
