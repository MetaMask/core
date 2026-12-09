import { describe, expect, it, vi } from 'vitest';

import { createFormatters, NumberFormatPresets } from './create-formatters.js';
import type {
  FormatCurrencyOptions,
  TrailingZeroDisplay,
} from './create-formatters.js';

const locale = 'en-US';

const invalidValues = [
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
];

describe('createFormatters', () => {
  it('uses the fallback locale when none is provided', () => {
    const { formatCurrency } = createFormatters({});
    expect(formatCurrency(1, 'USD')).toBe('$1.00');
  });
});

describe('formatNumber', () => {
  const { formatNumber } = createFormatters({ locale });

  it('formats a basic integer', () => {
    expect(formatNumber(1234)).toBe('1,234');
  });

  it('respects fraction digit options', () => {
    expect(
      formatNumber(1.2345, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }),
    ).toBe('1.23');
  });

  it('returns empty string for invalid number', () => {
    expect(formatNumber(NaN)).toBe('');
  });
});

describe('formatCurrency', () => {
  const { formatCurrency } = createFormatters({ locale });

  const testCases = [
    { value: 1_234.56, expected: '$1,234.56' },
    { value: 0, expected: '$0.00' },
    { value: -42.5, expected: '-$42.50' },
  ];

  it('formats values correctly', () => {
    testCases.forEach(({ value, expected }) => {
      expect(formatCurrency(value, 'USD')).toBe(expected);
    });
  });

  it('handles invalid values', () => {
    invalidValues.forEach((input) => {
      expect(formatCurrency(input, 'USD')).toBe('');
    });
  });

  it('formats values correctly with different locale', () => {
    const { formatCurrency: formatCurrencyGB } = createFormatters({
      locale: 'en-GB',
    });
    expect(formatCurrencyGB(1234.56, 'GBP')).toBe('£1,234.56');
  });

  it('falls back to two-decimal format when given an invalid currency code (RangeError)', () => {
    // An invalid currency code causes Intl.NumberFormat to throw RangeError;
    // the implementation falls back to a plain decimal format.
    expect(() => formatCurrency(1, 'INVALID_CURRENCY')).not.toThrow();
    expect(formatCurrency(1, 'INVALID_CURRENCY')).toBe('1.00');
  });

  it('re-throws non-RangeError errors from Intl.NumberFormat', () => {
    const original = Intl.NumberFormat;
    const typeError = new TypeError('unexpected');
    Intl.NumberFormat = vi.fn().mockImplementation(function () {
      throw typeError;
    }) as unknown as typeof Intl.NumberFormat;

    // Use a unique locale so the cache doesn't short-circuit the constructor call.
    const { formatCurrency: formatFresh } = createFormatters({
      locale: 'zz-ZZ-rethrow',
    });

    try {
      expect(() => formatFresh(1, 'USD')).toThrow(typeError);
    } finally {
      Intl.NumberFormat = original;
    }
  });

  it('uses narrow currency symbols when currencyDisplay is narrowSymbol', () => {
    const { formatCurrency: formatNarrow } = createFormatters({
      locale: 'en-GB',
      currencyDisplay: 'narrowSymbol',
    });
    const expected = new Intl.NumberFormat('en-GB', {
      style: 'currency',
      currency: 'USD',
      currencyDisplay: 'narrowSymbol',
    }).format(1234.56);
    expect(formatNarrow(1234.56, 'USD')).toBe(expected);
  });

  it('keeps the default currency display when currencyDisplay is omitted', () => {
    const { formatCurrency: formatDefault } = createFormatters({
      locale: 'en-GB',
    });
    const expected = new Intl.NumberFormat('en-GB', {
      style: 'currency',
      currency: 'USD',
    }).format(1234.56);
    expect(formatDefault(1234.56, 'USD')).toBe(expected);
  });

  it('allows per-call currencyDisplay options to override the default', () => {
    const { formatCurrency: formatNarrow } = createFormatters({
      locale: 'en-GB',
      currencyDisplay: 'narrowSymbol',
    });
    const expected = new Intl.NumberFormat('en-GB', {
      style: 'currency',
      currency: 'USD',
      currencyDisplay: 'code',
    }).format(10);
    expect(formatNarrow(10, 'USD', { currencyDisplay: 'code' })).toBe(expected);
  });
});

describe('currencyDisplay shared config', () => {
  it('applies currencyDisplay to formatCurrencyCompact and formatCurrencyWithMinThreshold', () => {
    const { formatCurrencyCompact, formatCurrencyWithMinThreshold } =
      createFormatters({
        locale: 'en-GB',
        currencyDisplay: 'narrowSymbol',
      });

    const expectedCompact = new Intl.NumberFormat('en-GB', {
      style: 'currency',
      currency: 'USD',
      currencyDisplay: 'narrowSymbol',
      notation: 'compact',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(1_500_000);
    expect(formatCurrencyCompact(1_500_000, 'USD')).toBe(expectedCompact);

    const expectedThreshold = `<${new Intl.NumberFormat('en-GB', {
      style: 'currency',
      currency: 'USD',
      currencyDisplay: 'narrowSymbol',
    }).format(0.01)}`;
    expect(formatCurrencyWithMinThreshold(0.001, 'USD')).toBe(
      expectedThreshold,
    );
  });
});

describe('trailingZeroDisplay shared config', () => {
  const languages = ['de', 'el', 'en', 'es', 'fr', 'hi', 'id', 'ja', 'ko'];
  const moreLanguages = ['pt', 'ru', 'fil', 'tr', 'vi', 'zh', 'nl', 'en-IN'];
  const nativeDigitLanguages = ['ar-EG', 'bn', 'fa', 'mr', 'my'];
  const currencies = ['USD', 'EUR', 'JPY', 'INR', 'KWD', 'CHF'];
  const values = [0, 28, -28, 28.5, 28.05, 27.999, 1234, 1_000_000, 0.001];

  it('matches native stripIfInteger output', () => {
    const actualResults: string[] = [];
    const expectedResults: string[] = [];

    for (const language of [
      ...languages,
      ...moreLanguages,
      ...nativeDigitLanguages,
    ]) {
      const { formatCurrency, formatCurrencyCompact } = createFormatters({
        locale: language,
        trailingZeroDisplay: 'stripIfInteger',
      });
      for (const currency of currencies) {
        for (const value of values) {
          const cases: {
            actual: string;
            options: Intl.NumberFormatOptions;
          }[] = [
            { actual: formatCurrency(value, currency), options: {} },
            {
              actual: formatCurrencyCompact(value, currency),
              options: {
                notation: 'compact',
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              },
            },
          ];
          for (const { actual, options } of cases) {
            // ES2022 types lack `trailingZeroDisplay`, but Node supports it.
            const nativeOptions: Intl.NumberFormatOptions & {
              trailingZeroDisplay: TrailingZeroDisplay;
            } = {
              style: 'currency',
              currency,
              trailingZeroDisplay: 'stripIfInteger',
              ...options,
            };
            const expected = new Intl.NumberFormat(
              language,
              nativeOptions,
            ).format(value);
            const label = `${language} ${currency} ${value}`;
            actualResults.push(`${label}: ${actual}`);
            expectedResults.push(`${label}: ${expected}`);
          }
        }
      }
    }

    expect(actualResults).toStrictEqual(expectedResults);
  });

  it('matches native stripIfInteger output for currency names', () => {
    const actualResults: string[] = [];
    const expectedResults: string[] = [];

    const compactOptions: Intl.NumberFormatOptions = {
      notation: 'compact',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    };
    for (const language of ['en', 'fr', 'ru', 'pl', 'cs', 'uk', 'ar-EG']) {
      const { formatCurrency } = createFormatters({
        locale: language,
        currencyDisplay: 'name',
        trailingZeroDisplay: 'stripIfInteger',
      });
      for (const value of [
        1, 2, 21, 1.5, 0.999, 1001, 1000.5, 1000.001, 1000.005,
      ]) {
        for (const options of [{}, compactOptions]) {
          // ES2022 types lack `trailingZeroDisplay`, but Node supports it.
          const nativeOptions: Intl.NumberFormatOptions & {
            trailingZeroDisplay: TrailingZeroDisplay;
          } = {
            style: 'currency',
            currency: 'USD',
            currencyDisplay: 'name',
            trailingZeroDisplay: 'stripIfInteger',
            ...options,
          };
          const expected = new Intl.NumberFormat(
            language,
            nativeOptions,
          ).format(value);
          const label = `${language} ${value} ${JSON.stringify(options)}`;
          actualResults.push(
            `${label}: ${formatCurrency(value, 'USD', options)}`,
          );
          expectedResults.push(`${label}: ${expected}`);
        }
      }
    }

    expect(actualResults).toStrictEqual(expectedResults);
  });

  it('drops zero decimals only from whole amounts', () => {
    const { formatCurrency } = createFormatters({
      locale,
      trailingZeroDisplay: 'stripIfInteger',
    });

    expect(formatCurrency(28, 'USD')).toBe('$28');
    expect(formatCurrency(-1234, 'USD')).toBe('-$1,234');
    expect(formatCurrency(28.5, 'USD')).toBe('$28.50');
    expect(formatCurrency(28.05, 'USD')).toBe('$28.05');
    expect(formatCurrency(1000, 'JPY')).toBe('¥1,000');
  });

  it('keeps whole amounts whole with a rounding step', () => {
    const { formatCurrency } = createFormatters({
      locale,
      trailingZeroDisplay: 'stripIfInteger',
    });
    // ES2022 types lack `roundingIncrement`, but Node supports it.
    const options: FormatCurrencyOptions & { roundingIncrement: number } = {
      roundingIncrement: 5,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    };

    expect(formatCurrency(28, 'USD', options)).toBe('$28');
    expect(formatCurrency(28.05, 'USD', options)).toBe('$28.05');
    const largeStep: FormatCurrencyOptions & { roundingIncrement: number } = {
      ...options,
      roundingIncrement: 500,
    };
    expect(formatCurrency(287.6, 'USD', largeStep)).toBe('$290');
    const defaultDecimals: FormatCurrencyOptions & {
      roundingIncrement: number;
    } = { roundingIncrement: 5 };
    expect(formatCurrency(27.98, 'USD', defaultDecimals)).toBe('$28');
  });

  it('keeps whole amounts whole with a rounding priority', () => {
    const { formatCurrency } = createFormatters({
      locale,
      trailingZeroDisplay: 'stripIfInteger',
    });
    // ES2022 types lack `roundingPriority`, but Node supports it.
    const options: FormatCurrencyOptions & { roundingPriority: string } = {
      maximumSignificantDigits: 2,
      roundingPriority: 'morePrecision',
    };

    expect(formatCurrency(1234.004, 'USD', options)).toBe('$1,234');
  });

  it('strips zeros in digit scripts outside Unicode decimal digits', () => {
    const { formatCurrency } = createFormatters({
      locale: 'zh-u-nu-hanidec',
      trailingZeroDisplay: 'stripIfInteger',
    });

    expect(formatCurrency(28, 'USD')).toBe('US$二八');
    expect(formatCurrency(28.5, 'USD')).toBe('US$二八.五〇');
  });

  it('strips zeros in a numbering system set per call', () => {
    const { formatCurrency } = createFormatters({
      locale,
      trailingZeroDisplay: 'stripIfInteger',
    });

    expect(formatCurrency(28, 'USD', { numberingSystem: 'arab' })).toBe(
      createFormatters({
        locale: 'en-u-nu-arab',
        trailingZeroDisplay: 'stripIfInteger',
      }).formatCurrency(28, 'USD'),
    );
  });

  it('strips zeros when an invalid currency code falls back', () => {
    const { formatCurrency } = createFormatters({
      locale,
      trailingZeroDisplay: 'stripIfInteger',
    });

    expect(formatCurrency(28, 'USDC')).toBe('28');
    expect(formatCurrency(28.5, 'USDC')).toBe('28.50');
  });

  it('applies to every currency helper', () => {
    const {
      formatCurrencyCompact,
      formatCurrencyWithMinThreshold,
      formatCurrencyTokenPrice,
    } = createFormatters({ locale, trailingZeroDisplay: 'stripIfInteger' });

    expect(formatCurrencyCompact(2_000_000, 'USD')).toBe('$2M');
    expect(formatCurrencyCompact(2_500_000, 'USD')).toBe('$2.50M');
    expect(formatCurrencyWithMinThreshold(0, 'USD')).toBe('$0');
    expect(formatCurrencyWithMinThreshold(0.001, 'USD')).toBe('<$0.01');
    expect(formatCurrencyWithMinThreshold(-0.001, 'USD')).toBe('-<$0.01');
    expect(formatCurrencyTokenPrice(0.9996, 'USD')).toBe('$1');
    expect(formatCurrencyTokenPrice(0.5, 'USD')).toBe('$0.500');
  });

  it('can be turned off for a single call', () => {
    const { formatCurrency } = createFormatters({
      locale,
      trailingZeroDisplay: 'stripIfInteger',
    });

    expect(formatCurrency(28, 'USD', { trailingZeroDisplay: 'auto' })).toBe(
      '$28.00',
    );
  });

  it('can be turned on for a single call', () => {
    const { formatCurrency } = createFormatters({ locale });

    expect(formatCurrency(28, 'USD')).toBe('$28.00');
    expect(
      formatCurrency(28, 'USD', { trailingZeroDisplay: 'stripIfInteger' }),
    ).toBe('$28');
  });

  it('does not throw on an unknown value', () => {
    const { formatCurrency } = createFormatters({
      locale,
      // @ts-expect-error Testing a value from an untyped caller.
      trailingZeroDisplay: 'strip',
    });

    expect(formatCurrency(28, 'USD')).toBe('28.00');
  });

  it('leaves non-currency helpers alone', () => {
    const { formatNumber, formatToken } = createFormatters({
      locale,
      trailingZeroDisplay: 'stripIfInteger',
    });

    expect(formatNumber(28, { minimumFractionDigits: 2 })).toBe('28.00');
    expect(formatToken(28, 'ETH', { minimumFractionDigits: 2 })).toBe(
      '28.00 ETH',
    );
  });
});

describe('formatCurrencyWithMinThreshold', () => {
  const { formatCurrencyWithMinThreshold } = createFormatters({ locale });

  const testCases = [
    { value: 0, expected: '$0.00' },

    // Values below minimum threshold
    { value: 0.000001, expected: '<$0.01' },
    { value: 0.001, expected: '<$0.01' },
    { value: -0.001, expected: '-<$0.01' },
    { value: -0.000001, expected: '-<$0.01' },

    // Values at and above minimum threshold
    { value: 0.01, expected: '$0.01' },
    { value: 0.1, expected: '$0.10' },
    { value: 1, expected: '$1.00' },
    { value: -0.01, expected: '-$0.01' },
    { value: -1, expected: '-$1.00' },
    { value: -100, expected: '-$100.00' },
    { value: 1_000, expected: '$1,000.00' },
    { value: 1_000_000, expected: '$1,000,000.00' },
  ];

  it('formats values correctly', () => {
    testCases.forEach(({ value, expected }) => {
      expect(formatCurrencyWithMinThreshold(value, 'USD')).toBe(expected);
    });
  });

  it('uses the smallest unit of zero-decimal currencies as the threshold', () => {
    expect(formatCurrencyWithMinThreshold(0, 'JPY')).toBe('¥0');
    expect(formatCurrencyWithMinThreshold(0.4, 'JPY')).toBe('<¥1');
    expect(formatCurrencyWithMinThreshold(-0.4, 'JPY')).toBe('-<¥1');
    expect(formatCurrencyWithMinThreshold(1, 'JPY')).toBe('¥1');
  });

  it('uses 0.01 as the threshold for unknown currency codes', () => {
    expect(formatCurrencyWithMinThreshold(0.001, 'USDC')).toBe('<0.01');
  });

  it('puts the less-than sign after a leading minus in other locales', () => {
    const { formatCurrencyWithMinThreshold: formatGerman } = createFormatters({
      locale: 'de-DE',
    });
    expect(formatGerman(0.001, 'EUR')).toBe('<0,01\u00a0€');
    expect(formatGerman(-0.001, 'EUR')).toBe('-<0,01\u00a0€');
  });

  it('puts the less-than sign first when the minus is not a prefix', () => {
    const { formatCurrencyWithMinThreshold: formatDutch } = createFormatters({
      locale: 'nl-NL',
    });
    expect(formatDutch(-0.001, 'EUR')).toBe('<€\u00a0-0,01');
  });

  it('handles invalid values', () => {
    invalidValues.forEach((input) => {
      expect(formatCurrencyWithMinThreshold(input, 'USD')).toBe('');
    });
  });
});

describe('formatCurrencyTokenPrice', () => {
  const { formatCurrencyTokenPrice } = createFormatters({ locale });

  const testCases = [
    { value: 0, expected: '$0.00' },

    // Values below minimum threshold
    { value: 0.000000001, expected: '<$0.00000001' },
    { value: -0.000000001, expected: '<$0.00000001' },

    // Values above minimum threshold but less than 1
    { value: 0.0000123, expected: '$0.0000123' },
    { value: 0.001, expected: '$0.00100' },
    { value: 0.999, expected: '$0.999' },

    // Values at and above 1 but less than 1,000,000
    { value: 1, expected: '$1.00' },
    { value: -1, expected: '-$1.00' },
    { value: -500, expected: '-$500.00' },

    // Values 1,000,000 and above
    { value: 1_000_000, expected: '$1.00M' },
    { value: -2_000_000, expected: '-$2.00M' },
  ];

  it('formats values correctly', () => {
    testCases.forEach(({ value, expected }) => {
      expect(formatCurrencyTokenPrice(value, 'USD')).toBe(expected);
    });
  });

  it('handles invalid values', () => {
    invalidValues.forEach((input) => {
      expect(formatCurrencyTokenPrice(input, 'USD')).toBe('');
    });
  });
});

describe('formatToken', () => {
  const { formatToken } = createFormatters({ locale });

  const testCases = [
    { value: 1.234, symbol: 'ETH', expected: '1.234 ETH' },
    { value: 0, symbol: 'USDC', expected: '0 USDC' },
    { value: 1_000, symbol: 'DAI', expected: '1,000 DAI' },
  ];

  it('formats token values', () => {
    testCases.forEach(({ value, symbol, expected }) => {
      expect(formatToken(value, symbol)).toBe(expected);
    });
  });

  it('handles invalid values', () => {
    invalidValues.forEach((input) => {
      expect(formatToken(input, 'ETH')).toBe('');
    });
  });
});

describe('formatTokenQuantity', () => {
  const { formatTokenQuantity } = createFormatters({ locale });

  const testCases = [
    { value: 0, symbol: 'ETH', expected: '0 ETH' },

    // Values below minimum threshold
    { value: 0.000000001, symbol: 'ETH', expected: '<0.00001 ETH' },
    { value: -0.000000001, symbol: 'ETH', expected: '<0.00001 ETH' },
    { value: 0.0000005, symbol: 'USDC', expected: '<0.00001 USDC' },

    // Values above minimum threshold but less than 1
    { value: 0.00001, symbol: 'ETH', expected: '0.0000100 ETH' },
    { value: 0.001234, symbol: 'BTC', expected: '0.00123 BTC' },
    { value: 0.123456, symbol: 'USDC', expected: '0.123 USDC' },

    // Values 1 and above but less than 1,000,000
    { value: 1, symbol: 'ETH', expected: '1 ETH' },
    { value: -1, symbol: 'ETH', expected: '-1 ETH' },
    { value: -25.5, symbol: 'ETH', expected: '-25.5 ETH' },
    { value: 1.2345678, symbol: 'BTC', expected: '1.235 BTC' },
    { value: 123.45678, symbol: 'USDC', expected: '123.457 USDC' },
    { value: 999_999, symbol: 'DAI', expected: '999,999 DAI' },

    // Values 1,000,000 and above
    { value: 1_000_000, symbol: 'ETH', expected: '1.00M ETH' },
    { value: -1_500_000, symbol: 'ETH', expected: '-1.50M ETH' },
    { value: 1_234_567, symbol: 'BTC', expected: '1.23M BTC' },
    { value: 1_000_000_000, symbol: 'USDC', expected: '1.00B USDC' },
  ];

  it('formats token quantities correctly', () => {
    testCases.forEach(({ value, symbol, expected }) => {
      expect(formatTokenQuantity(value, symbol)).toBe(expected);
    });
  });

  it('handles invalid values', () => {
    invalidValues.forEach((input) => {
      expect(formatTokenQuantity(input, 'ETH')).toBe('');
    });
  });
});

describe('formatTokenAmount', () => {
  const { formatTokenAmount } = createFormatters({ locale });

  const testCases = [
    // Zero: no trailing decimal
    { value: 0, symbol: 'ETH', expected: '0 ETH' },

    // Values below minimum threshold
    { value: 0.000000001, symbol: 'ETH', expected: '<0.00001 ETH' },
    { value: -0.000000001, symbol: 'ETH', expected: '<0.00001 ETH' },

    // Values above threshold but less than 1 (1-4 significant digits)
    { value: 0.5, symbol: 'ETH', expected: '0.5 ETH' },
    { value: 0.1234, symbol: 'BTC', expected: '0.1234 BTC' },

    // Values 1 and above but less than 1,000,000 (no trailing zeros)
    { value: 1, symbol: 'ETH', expected: '1 ETH' },
    { value: 1.5, symbol: 'ETH', expected: '1.5 ETH' },
    { value: 1.2345678, symbol: 'BTC', expected: '1.2346 BTC' },
    { value: 999_999, symbol: 'DAI', expected: '999,999 DAI' },

    // Values 1,000,000 and above (compact, no trailing zeros)
    { value: 1_000_000, symbol: 'ETH', expected: '1M ETH' },
    { value: 1_500_000, symbol: 'ETH', expected: '1.5M ETH' },
    { value: 1_234_567, symbol: 'BTC', expected: '1.23M BTC' },
  ];

  it('formats token amounts without trailing zeros', () => {
    testCases.forEach(({ value, symbol, expected }) => {
      expect(formatTokenAmount(value, symbol)).toBe(expected);
    });
  });

  it('handles invalid values', () => {
    invalidValues.forEach((input) => {
      expect(formatTokenAmount(input, 'ETH')).toBe('');
    });
  });
});

describe('formatPercentWithMinThreshold', () => {
  const { formatPercentWithMinThreshold } = createFormatters({ locale });

  it('formats zero as 0.00%', () => {
    expect(formatPercentWithMinThreshold(0)).toBe('0.00%');
  });

  it('shows small positive values as <0.01%', () => {
    // 0.00001 ratio = 0.001% which is below 0.01% floor
    expect(formatPercentWithMinThreshold(0.00001)).toBe('<0.01%');
  });

  it('shows small negative values as -<0.01%', () => {
    expect(formatPercentWithMinThreshold(-0.00001)).toBe('-<0.01%');
  });

  it('follows signDisplay for small values', () => {
    expect(
      formatPercentWithMinThreshold(0.00001, { signDisplay: 'always' }),
    ).toBe('+<0.01%');
    expect(
      formatPercentWithMinThreshold(-0.00001, { signDisplay: 'always' }),
    ).toBe('-<0.01%');
    expect(
      formatPercentWithMinThreshold(-0.00001, { signDisplay: 'never' }),
    ).toBe('<0.01%');
  });

  it('formats the threshold itself without a less-than sign', () => {
    expect(formatPercentWithMinThreshold(0.0001)).toBe('0.01%');
  });

  it('formats values at or above threshold normally', () => {
    // 0.1234 ratio = 12.34%
    expect(formatPercentWithMinThreshold(0.1234)).toBe('12.34%');
  });

  it('formats negative values correctly', () => {
    expect(formatPercentWithMinThreshold(-0.05)).toBe('-5.00%');
  });

  it('returns empty string for invalid values', () => {
    invalidValues.forEach((input) => {
      expect(formatPercentWithMinThreshold(input)).toBe('');
    });
  });
});

describe('formatCompact', () => {
  const { formatCompact } = createFormatters({ locale });

  it('formats large numbers in compact notation', () => {
    expect(formatCompact(1_000)).toBe('1.00K');
    expect(formatCompact(1_500_000)).toBe('1.50M');
  });

  it('formats small numbers with two decimal places', () => {
    expect(formatCompact(1.5)).toBe('1.50');
  });

  it('returns empty string for invalid values', () => {
    invalidValues.forEach((input) => {
      expect(formatCompact(input)).toBe('');
    });
  });
});

describe('formatDateTime', () => {
  const { formatDateTime } = createFormatters({ locale });

  it('formats a timestamp as a localized date+time string', () => {
    // March 15, 2024, 2:30 PM UTC
    const timestamp = new Date('2024-03-15T14:30:00Z').getTime();
    const result = formatDateTime(timestamp);
    expect(result).toMatch(/Mar/u);
    expect(result).toMatch(/15/u);
    expect(result).toMatch(/2024/u);
  });

  it('returns empty string for falsy timestamp', () => {
    expect(formatDateTime(0)).toBe('');
    expect(formatDateTime('')).toBe('');
  });

  it('returns empty string for an invalid date string', () => {
    expect(formatDateTime('not-a-date')).toBe('');
  });

  it('accepts string timestamps', () => {
    const result = formatDateTime('2024-03-15T14:30:00Z');
    expect(result).toMatch(/2024/u);
  });
});

describe('NumberFormatPresets and minThreshold', () => {
  const { formatCurrency, formatToken, formatCurrencyWithMinThreshold } =
    createFormatters({ locale: 'en' });
  const { compact } = NumberFormatPresets;

  describe('compact preset', () => {
    it('shortens currency with up to 2 decimals and no trailing zeros', () => {
      expect(formatCurrency(1_500_000, 'USD', compact)).toBe('$1.5M');
      expect(formatCurrency(1_234_567, 'USD', compact)).toBe('$1.23M');
      expect(formatCurrency(15_000_000, 'USD', compact)).toBe('$15M');
      expect(formatCurrency(999.5, 'USD', compact)).toBe('$999.5');
    });

    it('shortens token amounts the same way', () => {
      expect(formatToken(2_500, 'USDC', compact)).toBe('2.5K USDC');
      expect(formatToken(1_250_000, 'mUSD', compact)).toBe('1.25M mUSD');
    });

    it('takes overrides spread on top', () => {
      expect(
        formatCurrency(1_500_000, 'USD', {
          ...compact,
          minimumFractionDigits: 2,
        }),
      ).toBe('$1.50M');
      expect(
        formatCurrency(1_234_567, 'USD', {
          ...compact,
          minimumFractionDigits: 2,
        }),
      ).toBe('$1.23M');
      expect(
        formatToken(1_234_567, 'ETH', {
          ...compact,
          maximumSignificantDigits: 2,
        }),
      ).toBe('1.2M ETH');
    });
  });

  describe('minThreshold for currencies', () => {
    it("uses the currency's smallest unit with true", () => {
      expect(formatCurrency(0.004, 'USD', { minThreshold: true })).toBe(
        '<$0.01',
      );
      expect(formatCurrency(-0.004, 'USD', { minThreshold: true })).toBe(
        '-<$0.01',
      );
      expect(formatCurrency(0.4, 'JPY', { minThreshold: true })).toBe('<¥1');
    });

    it('leaves zero and larger amounts alone', () => {
      expect(formatCurrency(0, 'USD', { minThreshold: true })).toBe('$0.00');
      expect(formatCurrency(5, 'USD', { minThreshold: true })).toBe('$5.00');
      expect(formatCurrency(0.01, 'USD', { minThreshold: true })).toBe('$0.01');
    });

    it('takes an explicit threshold', () => {
      expect(formatCurrency(0.05, 'USD', { minThreshold: 0.1 })).toBe('<$0.10');
      expect(formatCurrency(0.0001, 'USD', { minThreshold: 0.001 })).toBe(
        '<$0.001',
      );
    });

    it('keeps a forced plus sign in front', () => {
      expect(
        formatCurrency(0.004, 'USD', {
          minThreshold: true,
          signDisplay: 'always',
        }),
      ).toBe('+<$0.01');
    });

    it('writes the threshold in full when combined with compact', () => {
      expect(
        formatCurrency(0.004, 'USD', { ...compact, minThreshold: true }),
      ).toBe('<$0.01');
      expect(
        formatCurrency(2_500_000, 'USD', { ...compact, minThreshold: true }),
      ).toBe('$2.5M');
    });

    it('shows negative zero without a sign', () => {
      expect(formatCurrencyWithMinThreshold(-0, 'USD')).toBe('$0.00');
      expect(formatCurrencyWithMinThreshold('-0', 'USD')).toBe('$0.00');
      expect(formatCurrency(-0, 'USD', { minThreshold: 0.1 })).toBe('$0.00');
    });

    it('uses the currency the call formats with', () => {
      expect(
        formatCurrency(0.4, 'USD', { currency: 'JPY', minThreshold: true }),
      ).toBe('<¥1');
    });

    it('ignores a threshold that is not a finite positive number', () => {
      expect(
        formatCurrency(0.004, 'USD', {
          minThreshold: Number.POSITIVE_INFINITY,
        }),
      ).toBe('$0.00');
    });

    it('matches formatCurrencyWithMinThreshold', () => {
      for (const value of [-0.004, 0, 0.004, 0.01, 1234.5]) {
        expect(formatCurrency(value, 'USD', { minThreshold: true })).toBe(
          formatCurrencyWithMinThreshold(value, 'USD'),
        );
      }
    });
  });

  describe('minThreshold for tokens', () => {
    it('shows small amounts as the threshold and keeps the symbol case', () => {
      expect(formatToken(0.004, 'mUSD', { minThreshold: 0.01 })).toBe(
        '<0.01 mUSD',
      );
      expect(formatToken(-0.004, 'USDC', { minThreshold: 0.01 })).toBe(
        '-<0.01 USDC',
      );
      expect(formatToken(0.000001, 'ETH', { minThreshold: 0.00001 })).toBe(
        '<0.00001 ETH',
      );
      expect(formatToken(1e-10, 'ETH', { minThreshold: 1e-8 })).toBe(
        '<0.00000001 ETH',
      );
    });

    it('leaves zero and larger amounts alone', () => {
      expect(formatToken(0, 'USDC', { minThreshold: 0.01 })).toBe('0 USDC');
      expect(
        formatToken(3, 'USDC', {
          minThreshold: 0.01,
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        }),
      ).toBe('3.00 USDC');
    });

    it('ignores a threshold that is not a finite positive number', () => {
      expect(formatToken(0.004, 'USDC', { minThreshold: 0 })).toBe(
        '0.004 USDC',
      );
      expect(formatToken(0.004, 'USDC', { minThreshold: Number.NaN })).toBe(
        '0.004 USDC',
      );
      expect(
        formatToken(0.4, 'ETH', { minThreshold: Number.POSITIVE_INFINITY }),
      ).toBe('0.4 ETH');
      // @ts-expect-error `true` is for currencies, which have a smallest unit.
      expect(formatToken(0.4, 'ETH', { minThreshold: true })).toBe('0.4 ETH');
    });

    it('writes a computed threshold without float noise', () => {
      expect(formatToken(0.1, 'ETH', { minThreshold: 0.1 + 0.2 })).toBe(
        '<0.3 ETH',
      );
    });

    it('shows negative zero without a sign', () => {
      expect(formatToken(-0, 'ETH', { minThreshold: 0.01 })).toBe('0 ETH');
    });

    it('returns an empty string for an invalid amount', () => {
      expect(formatToken(Number.NaN, 'USDC', { minThreshold: 0.01 })).toBe('');
    });
  });

  it('never passes minThreshold to Intl.NumberFormat', () => {
    const numberFormatSpy = vi.spyOn(Intl, 'NumberFormat');
    const { formatCurrency: format } = createFormatters({ locale: 'en-GB' });

    format(0.004, 'GBP', { ...compact, minThreshold: true });
    format(123_456, 'GBP', { ...compact, minThreshold: true });

    const passedOptions = JSON.stringify(numberFormatSpy.mock.calls);
    expect(passedOptions).toContain('"notation":"compact"');
    expect(passedOptions).not.toContain('"minThreshold":');
  });
});
