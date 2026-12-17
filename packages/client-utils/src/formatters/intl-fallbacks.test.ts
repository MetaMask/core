import { afterEach, describe, expect, it, vi } from 'vitest';

import type * as CreateFormattersModule from './create-formatters.js';
import type * as IntlFallbacksModule from './intl-fallbacks.js';

type Modules = {
  createFormatters: (typeof CreateFormattersModule)['createFormatters'];
  NumberFormatPresets: (typeof CreateFormattersModule)['NumberFormatPresets'];
  formatNumberWithHermesFallbacks: (typeof IntlFallbacksModule)['formatNumberWithHermesFallbacks'];
  getNarrowCurrencySymbol: (typeof IntlFallbacksModule)['getNarrowCurrencySymbol'];
};

// `roundingMode` is ES2023, newer than the repo's TypeScript lib.
type RuntimeOptions = Intl.NumberFormatOptions & {
  roundingMode?: 'halfEven';
  trailingZeroDisplay?: string;
  roundingIncrement?: number;
  roundingPriority?: string;
};

type NumberFormatClass = new (
  locales?: string | string[],
  options?: Intl.NumberFormatOptions,
) => Intl.NumberFormat;

const NativeNumberFormat = Intl.NumberFormat;

// The 15 mobile app languages.
const MOBILE_LANGUAGES = [
  'de',
  'el',
  'en',
  'es',
  'fil',
  'fr',
  'hi',
  'id',
  'ja',
  'ko',
  'pt',
  'ru',
  'tr',
  'vi',
  'zh',
];

const CURRENCIES = [
  'USD',
  'EUR',
  'CAD',
  'AUD',
  'GBP',
  'JPY',
  'CNY',
  'INR',
  'BRL',
  'KRW',
  'CHF',
  'SEK',
  'UAH',
  'TWD',
  'KWD',
  'BYN',
];

const VALUES = [
  0, -0, 1, 0.125, 1.005, 2.5, -2.5, 1234.5, -1234.5, 0.004, -0.004, 999.995,
  999_999.995, 1_500_000, -1_500_000,
];

const CURRENCY_OPTIONS: Intl.NumberFormatOptions[] = [
  { currencyDisplay: 'narrowSymbol' },
  {
    currencyDisplay: 'narrowSymbol',
    notation: 'compact',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  },
  { currencyDisplay: 'narrowSymbol', notation: 'compact' },
  { currencyDisplay: 'narrowSymbol', signDisplay: 'exceptZero' },
  { currencyDisplay: 'narrowSymbol', signDisplay: 'always' },
  {
    currencyDisplay: 'narrowSymbol',
    minimumSignificantDigits: 3,
    maximumSignificantDigits: 3,
  },
];

const NUMBER_OPTIONS: Intl.NumberFormatOptions[] = [
  { notation: 'compact', minimumFractionDigits: 2, maximumFractionDigits: 2 },
  { notation: 'compact' },
  {
    style: 'percent',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    signDisplay: 'exceptZero',
  },
  {
    style: 'percent',
    notation: 'compact',
    maximumFractionDigits: 1,
    signDisplay: 'always',
  },
  { minimumFractionDigits: 0, maximumFractionDigits: 4 },
];

/**
 * Build an `Intl.NumberFormat` that drops the options a Hermes build ignores.
 *
 * @param gaps - Which gaps to simulate.
 * @param gaps.compactNumber - Plain compact numbers print in full.
 * @param gaps.signDisplay - `signDisplay` is ignored.
 * @param gaps.halfEvenRounding - Ties round to even.
 * @param gaps.oldDigitRange - Follows the older spec, which throws when a
 * currency's default minimum decimals exceed the given maximum.
 * @returns A constructor to install as `Intl.NumberFormat`.
 */
function createRuntimeNumberFormat(gaps: {
  compactNumber: boolean;
  signDisplay: boolean;
  halfEvenRounding: boolean;
  oldDigitRange?: boolean;
}): NumberFormatClass {
  return class RuntimeNumberFormat extends NativeNumberFormat {
    constructor(
      locales?: string | string[],
      options: Intl.NumberFormatOptions = {},
    ) {
      const runtimeOptions: RuntimeOptions = { ...options };
      // Hermes has none of the ES2023 options.
      delete runtimeOptions.trailingZeroDisplay;
      delete runtimeOptions.roundingIncrement;
      delete runtimeOptions.roundingPriority;
      if (runtimeOptions.currencyDisplay === 'narrowSymbol') {
        runtimeOptions.currencyDisplay = 'symbol';
      }
      if (
        runtimeOptions.notation === 'compact' &&
        (runtimeOptions.style === 'currency' || gaps.compactNumber)
      ) {
        delete runtimeOptions.notation;
      }
      if (gaps.signDisplay) {
        delete runtimeOptions.signDisplay;
      }
      if (gaps.halfEvenRounding) {
        runtimeOptions.roundingMode = 'halfEven';
      }
      if (
        gaps.oldDigitRange &&
        runtimeOptions.style === 'currency' &&
        runtimeOptions.minimumFractionDigits === undefined &&
        runtimeOptions.maximumFractionDigits !== undefined &&
        runtimeOptions.maximumFractionDigits <
          (new NativeNumberFormat('en', {
            style: 'currency',
            currency: runtimeOptions.currency,
          }).resolvedOptions().minimumFractionDigits ?? 0)
      ) {
        throw new RangeError('maximumFractionDigits value is out of range');
      }
      super(locales, runtimeOptions);
    }
  };
}

// Android Hermes: narrow symbols and compact currency are broken.
const AndroidHermesNumberFormat = createRuntimeNumberFormat({
  compactNumber: false,
  signDisplay: false,
  halfEvenRounding: false,
});

// iOS Hermes: also plain compact, signDisplay, and rounding.
const IosHermesNumberFormat = createRuntimeNumberFormat({
  compactNumber: true,
  signDisplay: true,
  halfEvenRounding: true,
});

/**
 * Install a runtime `Intl.NumberFormat` and load fresh formatter modules, so
 * the support checks and caches start empty.
 *
 * @param numberFormat - The constructor to install.
 * @returns The freshly loaded modules.
 */
async function loadWithRuntime(
  numberFormat: NumberFormatClass,
): Promise<Modules> {
  Object.defineProperty(Intl, 'NumberFormat', {
    value: numberFormat,
    configurable: true,
    writable: true,
  });
  vi.resetModules();
  const { createFormatters, NumberFormatPresets } =
    await import('./create-formatters.js');
  const { formatNumberWithHermesFallbacks, getNarrowCurrencySymbol } =
    await import('./intl-fallbacks.js');
  return {
    createFormatters,
    NumberFormatPresets,
    formatNumberWithHermesFallbacks,
    getNarrowCurrencySymbol,
  };
}

/**
 * Format with V8's own `Intl.NumberFormat`, the expected output.
 *
 * @param locale - The locale.
 * @param options - The options.
 * @param value - The value.
 * @returns V8's output.
 */
function formatNatively(
  locale: string,
  options: Intl.NumberFormatOptions,
  value: number,
): string {
  return new NativeNumberFormat(locale, options).format(value);
}

/**
 * Get V8's narrow symbol, to skip currencies where this Node version's CLDR
 * data differs from the generated table.
 *
 * @param locale - The locale.
 * @param currency - The currency code.
 * @returns The narrow symbol.
 */
function getNativeNarrowSymbol(locale: string, currency: string): string {
  return (
    new NativeNumberFormat(locale, {
      style: 'currency',
      currency,
      currencyDisplay: 'narrowSymbol',
    })
      .formatToParts(1)
      .find((part) => part.type === 'currency')?.value ?? currency
  );
}

/**
 * Collect every case where the fallbacks differ from V8.
 *
 * @param modules - Modules loaded on a simulated runtime.
 * @param locales - Locales to check.
 * @param includeCompact - Whether to check compact notation.
 * @returns Descriptions of the mismatches.
 */
function findMismatches(
  modules: Modules,
  locales: string[],
  includeCompact: boolean,
): string[] {
  const { formatNumberWithHermesFallbacks, getNarrowCurrencySymbol } = modules;
  const getNumberFormat = (
    locale: string,
    options: Intl.NumberFormatOptions,
  ): Intl.NumberFormat => new Intl.NumberFormat(locale, options);
  const mismatches: string[] = [];
  const check = (
    locale: string,
    options: Intl.NumberFormatOptions,
    value: number,
  ): void => {
    const actual = formatNumberWithHermesFallbacks(
      getNumberFormat,
      locale,
      options,
      value,
    );
    const expected = formatNatively(locale, options, value);
    if (actual !== expected) {
      mismatches.push(
        `${locale} ${JSON.stringify(options)} ${value}: ${actual} !== ${expected}`,
      );
    }
  };

  for (const locale of locales) {
    for (const baseOptions of CURRENCY_OPTIONS) {
      if (!includeCompact && baseOptions.notation === 'compact') {
        continue;
      }
      for (const currency of CURRENCIES) {
        if (
          getNarrowCurrencySymbol(locale, currency) !==
          getNativeNarrowSymbol(locale, currency)
        ) {
          continue;
        }
        const options: Intl.NumberFormatOptions = {
          style: 'currency',
          currency,
          ...baseOptions,
        };
        VALUES.forEach((value) => check(locale, options, value));
      }
    }
    for (const options of NUMBER_OPTIONS) {
      if (!includeCompact && options.notation === 'compact') {
        continue;
      }
      VALUES.forEach((value) => check(locale, options, value));
    }
  }
  return mismatches;
}

/**
 * Put V8's own `Intl.NumberFormat` back.
 */
function restoreNumberFormat(): void {
  Object.defineProperty(Intl, 'NumberFormat', {
    value: NativeNumberFormat,
    configurable: true,
    writable: true,
  });
}

describe('formatNumberWithHermesFallbacks', () => {
  afterEach(restoreNumberFormat);

  describe('on a runtime without gaps', () => {
    it('formats with the runtime as is', async () => {
      const { createFormatters } = await loadWithRuntime(NativeNumberFormat);
      const { formatCurrency, formatCurrencyCompact } = createFormatters({
        locale: 'en',
        currencyDisplay: 'narrowSymbol',
      });

      expect(formatCurrency(1234.5, 'CAD')).toBe('$1,234.50');
      expect(formatCurrencyCompact(1_500_000, 'USD')).toBe('$1.50M');
    });
  });

  describe('on Android Hermes', () => {
    it('matches V8 for the mobile languages', async () => {
      const modules = await loadWithRuntime(AndroidHermesNumberFormat);

      expect(findMismatches(modules, MOBILE_LANGUAGES, true)).toStrictEqual([]);
    });

    it('matches V8 for regional locales and other scripts', async () => {
      const modules = await loadWithRuntime(AndroidHermesNumberFormat);

      expect(
        findMismatches(
          modules,
          ['pt-BR', 'zh-TW', 'en-GB', 'es-419', 'nl', 'sv', 'fi', 'uk'],
          true,
        ),
      ).toStrictEqual([]);
    });

    it('formats the cases the spike found', async () => {
      const { createFormatters } = await loadWithRuntime(
        AndroidHermesNumberFormat,
      );
      const en = createFormatters({
        locale: 'en',
        currencyDisplay: 'narrowSymbol',
      });
      const de = createFormatters({
        locale: 'de',
        currencyDisplay: 'narrowSymbol',
      });

      expect(en.formatCurrency(1234.5, 'CAD')).toBe('$1,234.50');
      expect(en.formatCurrencyCompact(1_500_000, 'USD')).toBe('$1.50M');
      expect(de.formatCurrencyCompact(1_500_000, 'EUR')).toBe(
        '1,50\u00a0Mio.\u00a0€',
      );
    });
  });

  describe('on iOS Hermes', () => {
    it('matches V8 for the mobile languages', async () => {
      const modules = await loadWithRuntime(IosHermesNumberFormat);

      expect(findMismatches(modules, MOBILE_LANGUAGES, false)).toStrictEqual(
        [],
      );
    });

    it('matches V8 for compact numbers in English', async () => {
      const modules = await loadWithRuntime(IosHermesNumberFormat);

      expect(findMismatches(modules, ['en'], true)).toStrictEqual([]);
    });

    it('uses English compact suffixes in other languages', async () => {
      const { createFormatters } = await loadWithRuntime(IosHermesNumberFormat);
      const { formatCurrencyCompact, formatCompact } = createFormatters({
        locale: 'de',
        currencyDisplay: 'narrowSymbol',
      });

      expect(formatCurrencyCompact(1_500_000, 'EUR')).toBe('1,50M\u00a0€');
      expect(formatCompact(2_300)).toBe('2,30K');
    });

    it('formats the cases the spike found', async () => {
      const { createFormatters } = await loadWithRuntime(IosHermesNumberFormat);
      const { formatCurrency, formatNumber } = createFormatters({
        locale: 'en',
        currencyDisplay: 'narrowSymbol',
      });
      const ja = createFormatters({ locale: 'ja' });

      expect(formatCurrency(5, 'USD', { signDisplay: 'always' })).toBe(
        '+$5.00',
      );
      expect(formatCurrency(0.125, 'USD')).toBe('$0.13');
      expect(ja.formatCurrency(1234.5, 'JPY')).toBe('￥1,235');
      expect(formatNumber(1_500_000, { notation: 'compact' })).toBe('1.5M');
    });

    it('scales compact percentages by 100', async () => {
      const { createFormatters } = await loadWithRuntime(IosHermesNumberFormat);
      const { formatNumber, formatPercentWithMinThreshold } = createFormatters({
        locale: 'en',
      });
      const options: Intl.NumberFormatOptions = {
        style: 'percent',
        notation: 'compact',
        maximumFractionDigits: 1,
        signDisplay: 'always',
      };

      expect(formatNumber(15, options)).toBe('+1.5K%');
      expect(formatNumber(10.724, options)).toBe('+1.1K%');
      expect(formatNumber(-25, options)).toBe('-2.5K%');
      expect(formatNumber(0.157, options)).toBe('+15.7%');
      expect(
        formatPercentWithMinThreshold(0.1235, {
          notation: 'compact',
          signDisplay: 'always',
        }),
      ).toBe('+12.35%');
    });

    it.each([
      ['en', [15, 10.724, -25, 0.157, -0.05, 0, 999.95, 1_500_000]],
      ['es', [0.157, -0.05, 0, 2.5, -9.99]],
      ['pt', [0.157, -0.05, 0, 2.5, -9.99]],
      ['ja', [0.157, -0.05, 0, 2.5, -9.99]],
    ])('matches V8 for compact percentages in %s', async (locale, values) => {
      const { createFormatters } = await loadWithRuntime(IosHermesNumberFormat);
      const { formatNumber } = createFormatters({ locale });
      const options: Intl.NumberFormatOptions = {
        style: 'percent',
        notation: 'compact',
        maximumFractionDigits: 1,
        signDisplay: 'always',
      };

      expect(values.map((value) => formatNumber(value, options))).toStrictEqual(
        values.map((value) => formatNatively(locale, options, value)),
      );
    });

    it('keeps the sign on values below the minimum thresholds', async () => {
      const { createFormatters } = await loadWithRuntime(IosHermesNumberFormat);
      const { formatCurrencyWithMinThreshold, formatPercentWithMinThreshold } =
        createFormatters({ locale: 'en', currencyDisplay: 'narrowSymbol' });

      expect(formatCurrencyWithMinThreshold(-0.001, 'CAD')).toBe('-<$0.01');
      expect(formatCurrencyWithMinThreshold(0.4, 'JPY')).toBe('<¥1');
      expect(
        formatPercentWithMinThreshold(0.00001, { signDisplay: 'always' }),
      ).toBe('+<0.01%');
      expect(formatPercentWithMinThreshold(-0.00001)).toBe('-<0.01%');
    });

    it('drops zero decimals from whole compact amounts', async () => {
      const { createFormatters } = await loadWithRuntime(IosHermesNumberFormat);
      const english = createFormatters({
        locale: 'en',
        currencyDisplay: 'narrowSymbol',
        trailingZeroDisplay: 'stripIfInteger',
      });
      const german = createFormatters({
        locale: 'de',
        trailingZeroDisplay: 'stripIfInteger',
      });

      expect(english.formatCurrencyCompact(2_000_000, 'CAD')).toBe('$2M');
      expect(english.formatCurrency(-28, 'CAD')).toBe('-$28');
      expect(german.formatCurrencyCompact(2_000_000, 'EUR')).toBe('2M\u00a0€');
      expect(german.formatCurrency(28, 'EUR')).toBe('28\u00a0€');
    });

    it('handles bigint, numeric strings, and extreme values', async () => {
      const { createFormatters } = await loadWithRuntime(IosHermesNumberFormat);
      const { formatCurrency, formatCompact, formatNumber } = createFormatters({
        locale: 'en',
        currencyDisplay: 'narrowSymbol',
      });

      expect(formatCurrency(-3n, 'CAD', { signDisplay: 'always' })).toBe(
        '-$3.00',
      );
      expect(formatCurrency('-2.5', 'CAD')).toBe('-$2.50');
      expect(formatNumber('1.005', { maximumFractionDigits: 2 })).toBe('1.01');
      expect(formatNumber(1e-7, { maximumFractionDigits: 2 })).toBe('0');
      expect(formatNumber(0.005, { maximumFractionDigits: 2 })).toBe('0.01');
      expect(formatNumber(99.5, { maximumFractionDigits: 0 })).toBe('100');
      expect(formatNumber(123_456, { maximumSignificantDigits: 2 })).toBe(
        '120,000',
      );
      expect(formatCompact(1e21)).toBe('1,000,000,000.00T');
    });

    it('follows every signDisplay value', async () => {
      const { createFormatters } = await loadWithRuntime(IosHermesNumberFormat);
      const { formatCurrency } = createFormatters({
        locale: 'en',
        currencyDisplay: 'narrowSymbol',
      });
      const signDisplays = ['auto', 'never', 'always', 'exceptZero'] as const;

      for (const signDisplay of signDisplays) {
        for (const value of [-5, -0.001, 0, 5]) {
          expect(formatCurrency(value, 'CAD', { signDisplay })).toBe(
            formatNatively(
              'en',
              {
                style: 'currency',
                currency: 'CAD',
                currencyDisplay: 'narrowSymbol',
                signDisplay,
              },
              value,
            ),
          );
        }
      }
    });

    it('supports signDisplay negative', async () => {
      const { formatNumberWithHermesFallbacks } = await loadWithRuntime(
        IosHermesNumberFormat,
      );
      const getNumberFormat = (
        locale: string,
        options: Intl.NumberFormatOptions,
      ): Intl.NumberFormat => new Intl.NumberFormat(locale, options);
      // `negative` is ES2023, newer than the repo's TypeScript lib.
      const options: Intl.NumberFormatOptions = { maximumFractionDigits: 2 };
      Reflect.set(options, 'signDisplay', 'negative');

      expect(
        formatNumberWithHermesFallbacks(getNumberFormat, 'en', options, -5),
      ).toBe('-5');
      expect(
        formatNumberWithHermesFallbacks(getNumberFormat, 'en', options, -0.001),
      ).toBe('0');
      expect(
        formatNumberWithHermesFallbacks(getNumberFormat, 'en', options, 5),
      ).toBe('5');
    });

    it('keeps the code for a currency Intl rejects', async () => {
      const { createFormatters } = await loadWithRuntime(IosHermesNumberFormat);
      const { formatCurrency } = createFormatters({
        locale: 'en',
        currencyDisplay: 'narrowSymbol',
      });

      expect(formatCurrency(3, 'USDC')).toBe('3.00');
    });
  });

  describe('with NumberFormatPresets.compact and minThreshold', () => {
    it.each([
      ['iOS', IosHermesNumberFormat],
      ['Android', AndroidHermesNumberFormat],
    ])('matches V8 on %s Hermes', async (_platform, runtime) => {
      const { createFormatters, NumberFormatPresets } =
        await loadWithRuntime(runtime);
      const { compact } = NumberFormatPresets;
      const { formatCurrency, formatToken } = createFormatters({
        locale: 'en',
        currencyDisplay: 'narrowSymbol',
      });
      const compactCurrency: Intl.NumberFormatOptions = {
        ...compact,
        style: 'currency',
        currency: 'CAD',
        currencyDisplay: 'narrowSymbol',
      };

      expect(
        [1_500_000, 1_234_567, -15_000_000, 999.5].map((value) =>
          formatCurrency(value, 'CAD', compact),
        ),
      ).toStrictEqual(
        [1_500_000, 1_234_567, -15_000_000, 999.5].map((value) =>
          formatNatively('en', compactCurrency, value),
        ),
      );
      expect(formatToken(2_500, 'USDC', compact)).toBe('2.5K USDC');
      expect(formatCurrency(-0.004, 'CAD', { minThreshold: true })).toBe(
        '-<$0.01',
      );
    });

    it('keeps the symbol of a 3-decimal currency on the older Intl spec', async () => {
      const { createFormatters, NumberFormatPresets } = await loadWithRuntime(
        createRuntimeNumberFormat({
          compactNumber: true,
          signDisplay: true,
          halfEvenRounding: true,
          oldDigitRange: true,
        }),
      );
      const { compact } = NumberFormatPresets;
      const { formatCurrency } = createFormatters({ locale: 'en' });

      expect(formatCurrency(1_500_000, 'KWD', compact)).toBe('KWD\u00a01.5M');
      expect(formatCurrency(1.5, 'BHD', compact)).toBe('BHD\u00a01.5');
    });
  });

  describe('when only rounding is off', () => {
    const RoundingOnlyNumberFormat = class extends NativeNumberFormat {
      constructor(
        locales?: string | string[],
        options: Intl.NumberFormatOptions = {},
      ) {
        const runtimeOptions: RuntimeOptions = {
          ...options,
          roundingMode: 'halfEven',
        };
        super(locales, runtimeOptions);
      }
    };

    it('rounds half away from zero', async () => {
      const { createFormatters } = await loadWithRuntime(
        RoundingOnlyNumberFormat,
      );
      const { formatCurrency, formatNumber } = createFormatters({
        locale: 'en',
      });

      expect(formatCurrency(0.125, 'USD')).toBe('$0.13');
      expect(formatCurrency(-0.125, 'USD')).toBe('-$0.13');
      expect(formatNumber(2.5, { maximumFractionDigits: 0 })).toBe('3');
    });

    it('leaves compact rounding to the runtime', async () => {
      const { createFormatters } = await loadWithRuntime(
        RoundingOnlyNumberFormat,
      );
      const { formatCompact } = createFormatters({ locale: 'en' });

      expect(formatCompact(1_234_567)).toBe('1.23M');
    });
  });

  describe('when only compact numbers are broken', () => {
    const CompactOnlyNumberFormat = createRuntimeNumberFormat({
      compactNumber: true,
      signDisplay: false,
      halfEvenRounding: false,
    });

    it('matches V8 in English', async () => {
      const modules = await loadWithRuntime(CompactOnlyNumberFormat);

      expect(findMismatches(modules, ['en'], true)).toStrictEqual([]);
    });

    it('formats compact numbers with significant digits', async () => {
      const { createFormatters } = await loadWithRuntime(
        CompactOnlyNumberFormat,
      );
      const { formatNumber } = createFormatters({ locale: 'en' });
      const options: Intl.NumberFormatOptions = {
        notation: 'compact',
        maximumSignificantDigits: 3,
      };

      expect(formatNumber(1_234_567, options)).toBe(
        formatNatively('en', options, 1_234_567),
      );
    });

    it('puts the sign in front of a compact suffix', async () => {
      const { createFormatters } = await loadWithRuntime(
        CompactOnlyNumberFormat,
      );
      const { formatCurrency } = createFormatters({ locale: 'nl' });
      const options: Intl.NumberFormatOptions = {
        notation: 'compact',
        signDisplay: 'always',
      };

      expect(formatCurrency(1_500_000, 'EUR', options)).toBe('+€\u00a01,5M');
      expect(formatCurrency(-1_500_000, 'EUR', options)).toBe('-€\u00a01,5M');
      expect(formatCurrency(-12, 'EUR', options)).toBe(
        formatNatively(
          'nl',
          { style: 'currency', currency: 'EUR', ...options },
          -12,
        ),
      );
    });
  });

  describe('when only signDisplay is broken', () => {
    const SignOnlyNumberFormat = createRuntimeNumberFormat({
      compactNumber: false,
      signDisplay: true,
      halfEvenRounding: false,
    });

    it('adds the sign to native compact numbers', async () => {
      const { createFormatters } = await loadWithRuntime(SignOnlyNumberFormat);
      const { formatNumber } = createFormatters({ locale: 'en' });
      const options: Intl.NumberFormatOptions = {
        notation: 'compact',
        signDisplay: 'always',
      };

      expect(formatNumber(1_500_000, options)).toBe('+1.5M');
      expect(formatNumber(-1_500_000, options)).toBe('-1.5M');
    });

    it('scales native compact percentages by 100', async () => {
      const { createFormatters } = await loadWithRuntime(SignOnlyNumberFormat);
      const { formatNumber } = createFormatters({ locale: 'en' });
      const options: Intl.NumberFormatOptions = {
        style: 'percent',
        notation: 'compact',
        signDisplay: 'always',
      };

      expect(formatNumber(15, options)).toBe('+1.5K%');
      expect(formatNumber(-0.157, options)).toBe('-16%');
    });

    it('rounds with only a minimum number of significant digits', async () => {
      const { createFormatters } = await loadWithRuntime(SignOnlyNumberFormat);
      const { formatNumber } = createFormatters({ locale: 'en' });
      const options: Intl.NumberFormatOptions = {
        minimumSignificantDigits: 2,
        signDisplay: 'exceptZero',
      };

      expect(formatNumber(1.5, options)).toBe(
        formatNatively('en', options, 1.5),
      );
      expect(formatNumber(0, options)).toBe(formatNatively('en', options, 0));
    });
  });

  describe('with accounting style and a forced sign', () => {
    it('shows gains with a plus sign, not parentheses', async () => {
      const { createFormatters } = await loadWithRuntime(IosHermesNumberFormat);
      const actual: string[] = [];
      const expected: string[] = [];

      for (const locale of MOBILE_LANGUAGES) {
        const { formatCurrency } = createFormatters({
          locale,
          currencyDisplay: 'narrowSymbol',
        });
        for (const signDisplay of ['always', 'exceptZero'] as const) {
          const options: Intl.NumberFormatOptions = {
            currencySign: 'accounting',
            signDisplay,
          };
          for (const value of [1, -1, 0, 1234.5]) {
            actual.push(formatCurrency(value, 'USD', options));
            expected.push(
              formatNatively(
                locale,
                {
                  style: 'currency',
                  currency: 'USD',
                  currencyDisplay: 'narrowSymbol',
                  ...options,
                },
                value,
              ),
            );
          }
        }
      }

      expect(actual).toStrictEqual(expected);
    });
  });

  describe('when the runtime omits resolved fraction digits', () => {
    const NoResolvedDigitsNumberFormat = class extends IosHermesNumberFormat {
      resolvedOptions(): Intl.ResolvedNumberFormatOptions {
        const resolved = super.resolvedOptions();
        Reflect.deleteProperty(resolved, 'maximumFractionDigits');
        return resolved;
      }
    };

    it('rounds to the ECMA-402 default of 3', async () => {
      const { createFormatters } = await loadWithRuntime(
        NoResolvedDigitsNumberFormat,
      );
      const { formatNumber } = createFormatters({ locale: 'en' });

      expect(formatNumber(1.2345)).toBe('1.235');
    });
  });

  describe('when a support check throws', () => {
    const ThrowingNumberFormat = class extends NativeNumberFormat {
      constructor(
        locales?: string | string[],
        options: Intl.NumberFormatOptions = {},
      ) {
        if (options.currencyDisplay === 'narrowSymbol') {
          throw new RangeError('Invalid currencyDisplay');
        }
        super(locales, options);
      }
    };

    it('treats the option as unsupported and never passes it on', async () => {
      const { createFormatters } = await loadWithRuntime(ThrowingNumberFormat);
      const { formatCurrency } = createFormatters({
        locale: 'en',
        currencyDisplay: 'narrowSymbol',
      });

      expect(formatCurrency(1234.5, 'CAD')).toBe('$1,234.50');
    });
  });

  describe('when currency output has no decimals', () => {
    const NoCurrencyDecimalsNumberFormat = class extends IosHermesNumberFormat {
      constructor(
        locales?: string | string[],
        options: Intl.NumberFormatOptions = {},
      ) {
        super(
          locales,
          options.style === 'currency'
            ? { ...options, minimumFractionDigits: 0, maximumFractionDigits: 0 }
            : options,
        );
      }
    };

    it('keeps the zeros in whole amounts', async () => {
      const { createFormatters } = await loadWithRuntime(
        NoCurrencyDecimalsNumberFormat,
      );
      const { formatCurrency } = createFormatters({
        locale: 'en',
        trailingZeroDisplay: 'stripIfInteger',
      });

      expect(formatCurrency(100, 'USD')).toBe('$100');
      expect(formatCurrency(1_000_000, 'USD')).toBe('$1,000,000');
    });
  });

  describe('with trailingZeroDisplay on Hermes', () => {
    /**
     * Format with V8's native `trailingZeroDisplay: 'stripIfInteger'`.
     *
     * @param locale - The locale.
     * @param options - The options.
     * @param value - The value.
     * @returns V8's output.
     */
    function formatStrippedNatively(
      locale: string,
      options: Intl.NumberFormatOptions,
      value: number,
    ): string {
      const nativeOptions: Intl.NumberFormatOptions & {
        trailingZeroDisplay: string;
      } = { ...options, trailingZeroDisplay: 'stripIfInteger' };
      return new NativeNumberFormat(locale, nativeOptions).format(value);
    }

    it.each([
      ['iOS', IosHermesNumberFormat],
      ['Android', AndroidHermesNumberFormat],
    ])('matches V8 on %s Hermes', async (_platform, runtime) => {
      const { createFormatters } = await loadWithRuntime(runtime);
      const actual: string[] = [];
      const expected: string[] = [];

      for (const locale of [
        'en',
        'fr',
        'ru',
        'ar-EG',
        'en-u-nu-arab',
        'zh-u-nu-hanidec',
      ]) {
        const { formatCurrency } = createFormatters({
          locale,
          trailingZeroDisplay: 'stripIfInteger',
        });
        for (const currency of ['USD', 'EUR', 'JPY', 'KWD', 'XCG']) {
          for (const value of [0, 28, -28, 28.5, 28.05, 27.999, 1234, 0.001]) {
            actual.push(
              `${locale} ${currency} ${value}: ${formatCurrency(value, currency)}`,
            );
            expected.push(
              `${locale} ${currency} ${value}: ${formatStrippedNatively(locale, { style: 'currency', currency }, value)}`,
            );
          }
        }
      }

      expect(actual).toStrictEqual(expected);
    });

    it('keeps the first pass for compact amounts that only round to whole', async () => {
      const { createFormatters } = await loadWithRuntime(
        AndroidHermesNumberFormat,
      );
      const { formatCurrencyCompact } = createFormatters({
        locale: 'en',
        trailingZeroDisplay: 'stripIfInteger',
      });

      expect(formatCurrencyCompact(1_000_000.4, 'USD')).toBe('$1M');
      expect(formatCurrencyCompact(1_000_000, 'USD')).toBe('$1M');
      expect(formatCurrencyCompact(1_500_000, 'USD')).toBe('$1.50M');
    });

    it('strips zeros in a numbering system set per call', async () => {
      const { createFormatters } = await loadWithRuntime(IosHermesNumberFormat);
      const { formatCurrency } = createFormatters({
        locale: 'en',
        trailingZeroDisplay: 'stripIfInteger',
      });

      expect(formatCurrency(28, 'USD', { numberingSystem: 'arab' })).toBe(
        formatStrippedNatively(
          'en',
          { style: 'currency', currency: 'USD', numberingSystem: 'arab' },
          28,
        ),
      );
    });

    it('strips zeros when an invalid currency code falls back', async () => {
      const { createFormatters } = await loadWithRuntime(IosHermesNumberFormat);
      const { formatCurrency } = createFormatters({
        locale: 'en',
        trailingZeroDisplay: 'stripIfInteger',
      });

      expect(formatCurrency(28, 'USDC')).toBe('28');
      expect(formatCurrency(28.5, 'USDC')).toBe('28.50');
    });

    it('strips zeros from an invalid currency code whose fallback has other separators', async () => {
      const { createFormatters } = await loadWithRuntime(
        AndroidHermesNumberFormat,
      );
      const swissFrench = createFormatters({
        locale: 'fr-CH',
        trailingZeroDisplay: 'stripIfInteger',
      });
      const english = createFormatters({
        locale: 'en',
        trailingZeroDisplay: 'stripIfInteger',
      });

      expect(swissFrench.formatCurrency(0, 'USDC')).toBe('0');
      expect(swissFrench.formatCurrency(28.5, 'USDC')).toBe('28,50');
      expect(
        english.formatCurrency(28, 'USDC', { numberingSystem: 'arab' }),
      ).toBe('28');
    });

    it('reads the decimal separator from the currency being formatted', async () => {
      const { createFormatters } = await loadWithRuntime(
        AndroidHermesNumberFormat,
      );
      const { formatCurrency } = createFormatters({
        locale: 'pt-PT',
        trailingZeroDisplay: 'stripIfInteger',
      });

      for (const value of [1000, 1_000_000, 1_000_000.5]) {
        expect(formatCurrency(value, 'PTE')).toBe(
          formatStrippedNatively(
            'pt-PT',
            { style: 'currency', currency: 'PTE' },
            value,
          ),
        );
      }
    });

    it.each(['de', 'de-CH', 'en', 'fr'])(
      'keeps significant-digit rounding in compact %s amounts',
      async (locale) => {
        const { createFormatters } = await loadWithRuntime(
          AndroidHermesNumberFormat,
        );
        const { formatCurrency } = createFormatters({
          locale,
          trailingZeroDisplay: 'stripIfInteger',
        });
        const options: Intl.NumberFormatOptions = {
          notation: 'compact',
          minimumSignificantDigits: 3,
          maximumSignificantDigits: 3,
        };

        const expected = formatStrippedNatively(
          locale,
          { style: 'currency', currency: 'USD', ...options },
          999_999,
        );
        expect(formatCurrency(999_999, 'USD', options)).toBe(expected);
      },
    );

    it.each(['ru', 'pl', 'uk', 'en'])(
      'picks the whole-amount currency name in compact %s amounts',
      async (locale) => {
        const { createFormatters } = await loadWithRuntime(
          AndroidHermesNumberFormat,
        );
        const { formatCurrency } = createFormatters({
          locale,
          trailingZeroDisplay: 'stripIfInteger',
        });
        const options: Intl.NumberFormatOptions = {
          notation: 'compact',
          currencyDisplay: 'name',
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        };
        const actual: string[] = [];
        const expected: string[] = [];

        for (const value of [
          1, 2, 5, 1.5, 21, 1000, 1001, 1000.5, 1500, -1500, 1_230_000,
          1_000_000, 2_000_000, 5_000_000,
        ]) {
          actual.push(`${value}: ${formatCurrency(value, 'USD', options)}`);
          expected.push(
            `${value}: ${formatStrippedNatively(locale, { style: 'currency', currency: 'USD', ...options }, value)}`,
          );
        }

        expect(actual).toStrictEqual(expected);
      },
    );
  });

  describe('when signed output drops the symbol', () => {
    const ParenthesesNumberFormat = class extends IosHermesNumberFormat {
      format(value: number | bigint): string {
        const formatted = super.format(value);
        return formatted.startsWith('-')
          ? `(${formatted.replace(/[^\d.,]/gu, '')})`
          : formatted;
      }
    };

    it('leaves the signed text as the runtime printed it', async () => {
      const { createFormatters } = await loadWithRuntime(
        ParenthesesNumberFormat,
      );
      const { formatCurrency } = createFormatters({
        locale: 'en',
        currencyDisplay: 'narrowSymbol',
      });

      expect(formatCurrency(-5, 'CAD', { signDisplay: 'always' })).toBe(
        '(5.00)',
      );
    });
  });

  describe('with userCurrency', () => {
    const runtimes = [
      { name: 'Android Hermes', runtime: AndroidHermesNumberFormat },
      { name: 'iOS Hermes', runtime: IosHermesNumberFormat },
    ];

    it.each(runtimes)(
      'names another currency on $name',
      async ({ runtime }) => {
        const { createFormatters, NumberFormatPresets } =
          await loadWithRuntime(runtime);
        const {
          formatCurrency,
          formatCurrencyCompact,
          formatCurrencyWithMinThreshold,
          formatCurrencyTokenPrice,
        } = createFormatters({
          locale: 'en',
          currencyDisplay: 'narrowSymbol',
          userCurrency: 'CAD',
        });

        expect(formatCurrency(100, 'USD')).toBe('US$100.00');
        expect(formatCurrency(-1234.5, 'usd')).toBe('-US$1,234.50');
        expect(formatCurrency(5, 'USD', { signDisplay: 'always' })).toBe(
          '+US$5.00',
        );
        expect(formatCurrency(100, 'EUR')).toBe('€100.00');
        expect(formatCurrency(100, 'JPY')).toBe('JP¥100');
        expect(formatCurrencyCompact(1_500_000, 'USD')).toBe('US$1.50M');
        expect(
          formatCurrency(1_500_000, 'USD', NumberFormatPresets.compact),
        ).toBe('US$1.5M');
        expect(formatCurrencyWithMinThreshold(0.001, 'USD')).toBe('<US$0.01');
        expect(formatCurrencyWithMinThreshold(-0.001, 'USD')).toBe('-<US$0.01');
        expect(formatCurrencyTokenPrice(0.1234, 'USD')).toBe('US$0.123');
        expect(
          formatCurrency(28, 'USD', { trailingZeroDisplay: 'stripIfInteger' }),
        ).toBe('US$28');
      },
    );

    it.each(runtimes)(
      "keeps the narrow symbol for the user's currency on $name",
      async ({ runtime }) => {
        const { createFormatters } = await loadWithRuntime(runtime);
        const { formatCurrency } = createFormatters({
          locale: 'en',
          currencyDisplay: 'narrowSymbol',
          userCurrency: 'CAD',
        });

        expect(formatCurrency(100, 'CAD')).toBe('$100.00');
        expect(formatCurrency(-1234.5, 'cad')).toBe('-$1,234.50');
      },
    );

    it.each(runtimes)(
      'puts the symbol where the locale does on $name',
      async ({ runtime }) => {
        const { createFormatters } = await loadWithRuntime(runtime);
        const format = (locale: string): string =>
          createFormatters({
            locale,
            currencyDisplay: 'narrowSymbol',
            userCurrency: 'EUR',
          }).formatCurrency(100, 'USD');

        expect(format('de')).toBe('100,00\u00a0US$');
        expect(format('es')).toBe('100,00\u00a0US$');
        expect(format('fr')).toBe('100,00\u00a0$US');
        expect(format('ja')).toBe('US$100.00');
        expect(format('en-CA')).toBe('US$100.00');
      },
    );

    it.each(runtimes)(
      'only changes currencies whose sign is shared on $name',
      async ({ runtime }) => {
        const { createFormatters } = await loadWithRuntime(runtime);
        const { formatCurrency } = createFormatters({
          locale: 'en',
          currencyDisplay: 'narrowSymbol',
          userCurrency: 'USD',
        });

        expect(formatCurrency(100, 'TRY')).toBe('₺100.00');
        expect(formatCurrency(100, 'GBP')).toBe('£100.00');
        expect(formatCurrency(100, 'ARS')).toBe('ARS\u00a0100.00');
        expect(formatCurrency(100, 'SGD')).toBe('SGD\u00a0100.00');
      },
    );

    it('does not need formatToParts, which Hermes on iOS lacks', async () => {
      const NoPartsNumberFormat = class extends IosHermesNumberFormat {
        formatToParts(): never {
          throw new Error('Hermes on iOS has no formatToParts');
        }
      };
      const { createFormatters } = await loadWithRuntime(NoPartsNumberFormat);
      const { formatCurrency } = createFormatters({
        locale: 'en',
        currencyDisplay: 'narrowSymbol',
        userCurrency: 'CAD',
      });

      expect(formatCurrency(100, 'USD')).toBe('US$100.00');
      expect(formatCurrency(100, 'ARS')).toBe('ARS\u00a0100.00');
    });
  });
});

describe('getNarrowCurrencySymbol', () => {
  afterEach(restoreNumberFormat);

  it('prefers the regional locale, then the language, then English', async () => {
    const { getNarrowCurrencySymbol } =
      await loadWithRuntime(NativeNumberFormat);

    expect(getNarrowCurrencySymbol('zh-TW', 'TWD')).toBe('$');
    expect(getNarrowCurrencySymbol('zh', 'TWD')).toBe('NT$');
    expect(getNarrowCurrencySymbol('ja-JP', 'JPY')).toBe('￥');
    expect(getNarrowCurrencySymbol('en_US', 'cad')).toBe('$');
    expect(getNarrowCurrencySymbol('es-419', 'USD')).toBe('$');
  });

  it('finds the region after a script subtag', async () => {
    const { getNarrowCurrencySymbol } =
      await loadWithRuntime(NativeNumberFormat);

    expect(getNarrowCurrencySymbol('zh-Hant-TW', 'TWD')).toBe(
      getNativeNarrowSymbol('zh-TW', 'TWD'),
    );
    expect(getNarrowCurrencySymbol('zh-Hans-CN', 'CNY')).toBe(
      getNativeNarrowSymbol('zh-CN', 'CNY'),
    );
    expect(getNarrowCurrencySymbol('zh-Hant', 'TWD')).toBe(
      getNarrowCurrencySymbol('zh', 'TWD'),
    );
  });

  it('maps Tagalog to Filipino and keeps unknown codes', async () => {
    const { getNarrowCurrencySymbol } =
      await loadWithRuntime(NativeNumberFormat);

    expect(getNarrowCurrencySymbol('tl', 'PHP')).toBe('₱');
    expect(getNarrowCurrencySymbol('en', 'XYZ')).toBe('XYZ');
  });
});
