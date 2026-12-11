import { describe, expect, it } from 'vitest';

import { createFormatters, NumberFormatPresets } from './create-formatters.js';
import { EXPLICIT_CURRENCY_SYMBOLS } from './explicit-currency-symbols.js';

const NBSP = ' ';

describe('EXPLICIT_CURRENCY_SYMBOLS', () => {
  it.each(Object.entries(EXPLICIT_CURRENCY_SYMBOLS))(
    'matches the CLDR root symbol for %s',
    (currency, symbol) => {
      const parts = new Intl.NumberFormat('en-001', {
        style: 'currency',
        currency,
      }).formatToParts(1);

      expect(parts.find(({ type }) => type === 'currency')?.value).toBe(symbol);
    },
  );
});

describe('createFormatters with userCurrency', () => {
  it.each([
    // The user's own currency keeps the narrow symbol.
    { locale: 'en', userCurrency: 'USD', currency: 'USD', expected: '$100.00' },
    { locale: 'en', userCurrency: 'CAD', currency: 'CAD', expected: '$100.00' },
    { locale: 'en', userCurrency: 'EUR', currency: 'EUR', expected: '€100.00' },
    {
      locale: 'en-CA',
      userCurrency: 'CAD',
      currency: 'CAD',
      expected: '$100.00',
    },
    {
      locale: 'de',
      userCurrency: 'EUR',
      currency: 'EUR',
      expected: `100,00${NBSP}€`,
    },
    { locale: 'ja', userCurrency: 'JPY', currency: 'JPY', expected: '￥100' },
    // Any other currency names itself.
    {
      locale: 'en',
      userCurrency: 'CAD',
      currency: 'USD',
      expected: 'US$100.00',
    },
    {
      locale: 'en',
      userCurrency: 'EUR',
      currency: 'USD',
      expected: 'US$100.00',
    },
    {
      locale: 'en',
      userCurrency: 'USD',
      currency: 'CAD',
      expected: 'CA$100.00',
    },
    { locale: 'en', userCurrency: 'USD', currency: 'EUR', expected: '€100.00' },
    { locale: 'en', userCurrency: 'CNY', currency: 'JPY', expected: 'JP¥100' },
    {
      locale: 'en',
      userCurrency: 'ETH',
      currency: 'USD',
      expected: 'US$100.00',
    },
    {
      locale: 'en-CA',
      userCurrency: 'CAD',
      currency: 'USD',
      expected: 'US$100.00',
    },
    {
      locale: 'en-CA',
      userCurrency: 'USD',
      currency: 'CAD',
      expected: 'CA$100.00',
    },
    {
      locale: 'de',
      userCurrency: 'EUR',
      currency: 'USD',
      expected: `100,00${NBSP}US$`,
    },
    {
      locale: 'de',
      userCurrency: 'USD',
      currency: 'CAD',
      expected: `100,00${NBSP}CA$`,
    },
    {
      locale: 'es',
      userCurrency: 'EUR',
      currency: 'USD',
      expected: `100,00${NBSP}US$`,
    },
    {
      locale: 'es',
      userCurrency: 'USD',
      currency: 'EUR',
      expected: `100,00${NBSP}€`,
    },
    {
      locale: 'fr',
      userCurrency: 'CAD',
      currency: 'USD',
      expected: `100,00${NBSP}$US`,
    },
    {
      locale: 'fr',
      userCurrency: 'USD',
      currency: 'CAD',
      expected: `100,00${NBSP}$CA`,
    },
    {
      locale: 'ja',
      userCurrency: 'JPY',
      currency: 'USD',
      expected: 'US$100.00',
    },
    { locale: 'ja', userCurrency: 'USD', currency: 'EUR', expected: '€100.00' },
    // Japanese prints the full-width `￥`, so it is swapped like a bare `¥`.
    { locale: 'ja', userCurrency: 'CNY', currency: 'JPY', expected: 'JP¥100' },
    { locale: 'ja', userCurrency: 'USD', currency: 'JPY', expected: 'JP¥100' },
  ])(
    'formats $currency for a $userCurrency user in $locale as $expected',
    ({ locale, userCurrency, currency, expected }) => {
      const { formatCurrency } = createFormatters({
        locale,
        currencyDisplay: 'narrowSymbol',
        userCurrency,
      });

      expect(formatCurrency(100, currency)).toBe(expected);
    },
  );

  it.each([
    { userCurrency: 'cad', currency: 'usd', expected: 'US$100.00' },
    { userCurrency: 'CAD', currency: 'Usd', expected: 'US$100.00' },
    { userCurrency: 'usd', currency: 'USD', expected: '$100.00' },
    { userCurrency: 'USD', currency: 'usd', expected: '$100.00' },
  ])(
    'compares $currency with $userCurrency in any letter case',
    ({ userCurrency, currency, expected }) => {
      const { formatCurrency } = createFormatters({
        locale: 'en',
        currencyDisplay: 'narrowSymbol',
        userCurrency,
      });

      expect(formatCurrency(100, currency)).toBe(expected);
    },
  );

  describe('for an amount in another currency', () => {
    const {
      formatCurrency,
      formatCurrencyCompact,
      formatCurrencyWithMinThreshold,
      formatCurrencyTokenPrice,
      formatToken,
    } = createFormatters({
      locale: 'en',
      currencyDisplay: 'narrowSymbol',
      userCurrency: 'CAD',
    });

    it('keeps the sign in front of the symbol', () => {
      expect(formatCurrency(-1234.5, 'USD')).toBe('-US$1,234.50');
      expect(formatCurrency(5, 'USD', { signDisplay: 'always' })).toBe(
        '+US$5.00',
      );
    });

    it('formats compact amounts', () => {
      expect(formatCurrencyCompact(1_500_000, 'USD')).toBe('US$1.50M');
      expect(
        formatCurrency(1_500_000, 'USD', NumberFormatPresets.compact),
      ).toBe('US$1.5M');
    });

    it('formats amounts below the minimum threshold', () => {
      expect(formatCurrencyWithMinThreshold(0.001, 'USD')).toBe('<US$0.01');
      expect(formatCurrencyWithMinThreshold(-0.001, 'USD')).toBe('-<US$0.01');
      expect(formatCurrencyWithMinThreshold(0, 'USD')).toBe('US$0.00');
    });

    it('formats token prices', () => {
      expect(formatCurrencyTokenPrice(0.000000001, 'USD')).toBe(
        '<US$0.00000001',
      );
      expect(formatCurrencyTokenPrice(0.1234, 'USD')).toBe('US$0.123');
      expect(formatCurrencyTokenPrice(2_500_000, 'USD')).toBe('US$2.50M');
    });

    it('drops the zero decimals of whole amounts', () => {
      expect(
        formatCurrency(28, 'USD', { trailingZeroDisplay: 'stripIfInteger' }),
      ).toBe('US$28');
    });

    it('lets a call pick its own currency display', () => {
      expect(formatCurrency(100, 'USD', { currencyDisplay: 'code' })).toBe(
        `USD${NBSP}100.00`,
      );
      expect(
        formatCurrency(100, 'USD', { currencyDisplay: 'narrowSymbol' }),
      ).toBe('$100.00');
    });

    it('treats an undefined call currency display as not set', () => {
      expect(formatCurrency(100, 'USD', { currencyDisplay: undefined })).toBe(
        'US$100.00',
      );
      expect(formatCurrency(100, 'ARS', { currencyDisplay: undefined })).toBe(
        `ARS${NBSP}100.00`,
      );
    });

    it('leaves an invalid currency code as a plain number', () => {
      expect(formatCurrency(100, 'USDC')).toBe('100.00');
    });

    it('leaves token amounts alone', () => {
      expect(formatToken(100, 'USD')).toBe('100 USD');
    });
  });

  it.each([
    { currency: 'EUR', expected: '€100.00' },
    { currency: 'GBP', expected: '£100.00' },
    { currency: 'TRY', expected: '₺100.00' },
    { currency: 'RUB', expected: '₽100.00' },
    { currency: 'INR', expected: '₹100.00' },
    { currency: 'PLN', expected: `zł${NBSP}100.00` },
    { currency: 'BRL', expected: 'R$100.00' },
  ])(
    'keeps the symbol of $currency, which no other currency shares',
    ({ currency, expected }) => {
      const { formatCurrency } = createFormatters({
        locale: 'en',
        currencyDisplay: 'narrowSymbol',
        userCurrency: 'USD',
      });

      expect(formatCurrency(100, currency)).toBe(expected);
    },
  );

  it.each([
    {
      locale: 'en',
      userCurrency: 'USD',
      currency: 'ARS',
      expected: `ARS${NBSP}100.00`,
    },
    {
      locale: 'en',
      userCurrency: 'EUR',
      currency: 'SGD',
      expected: `SGD${NBSP}100.00`,
    },
    {
      locale: 'en-SG',
      userCurrency: 'USD',
      currency: 'SGD',
      expected: `SGD${NBSP}100.00`,
    },
    {
      locale: 'es-AR',
      userCurrency: 'USD',
      currency: 'ARS',
      expected: `ARS${NBSP}100,00`,
    },
    {
      locale: 'es-AR',
      userCurrency: 'ARS',
      currency: 'ARS',
      expected: `$${NBSP}100,00`,
    },
    {
      locale: 'es-AR',
      userCurrency: 'ARS',
      currency: 'USD',
      expected: `US$${NBSP}100,00`,
    },
  ])(
    'formats $currency for a $userCurrency user in $locale without a bare shared sign',
    ({ locale, userCurrency, currency, expected }) => {
      const { formatCurrency } = createFormatters({
        locale,
        currencyDisplay: 'narrowSymbol',
        userCurrency,
      });

      expect(formatCurrency(100, currency)).toBe(expected);
    },
  );

  it.each([
    {
      locale: 'en',
      userCurrency: 'SEK',
      currency: 'NOK',
      expected: `NOK${NBSP}100.00`,
    },
    {
      locale: 'en',
      userCurrency: 'NOK',
      currency: 'SEK',
      expected: `SEK${NBSP}100.00`,
    },
    {
      locale: 'en',
      userCurrency: 'GBP',
      currency: 'GIP',
      expected: `GIP${NBSP}100.00`,
    },
    {
      locale: 'en',
      userCurrency: 'GIP',
      currency: 'GBP',
      expected: `GBP${NBSP}100.00`,
    },
    {
      locale: 'sv',
      userCurrency: 'SEK',
      currency: 'NOK',
      expected: `100,00${NBSP}NOK`,
    },
    // The user's own currency and unrelated users keep the symbol.
    {
      locale: 'en',
      userCurrency: 'SEK',
      currency: 'SEK',
      expected: `kr${NBSP}100.00`,
    },
    {
      locale: 'en',
      userCurrency: 'USD',
      currency: 'SEK',
      expected: `kr${NBSP}100.00`,
    },
    {
      locale: 'en',
      userCurrency: 'ETH',
      currency: 'GBP',
      expected: '£100.00',
    },
  ])(
    'formats $currency for a $userCurrency user in $locale without the symbol of the user currency',
    ({ locale, userCurrency, currency, expected }) => {
      const { formatCurrency } = createFormatters({
        locale,
        currencyDisplay: 'narrowSymbol',
        userCurrency,
      });

      expect(formatCurrency(100, currency)).toBe(expected);
    },
  );

  it.each([
    { locale: 'en-AU', userCurrency: 'AUD' },
    { locale: 'es-MX', userCurrency: 'MXN' },
  ])(
    'keeps the code $locale prints for another currency',
    ({ locale, userCurrency }) => {
      const { formatCurrency } = createFormatters({
        locale,
        currencyDisplay: 'narrowSymbol',
        userCurrency,
      });

      expect(formatCurrency(100, 'USD')).toBe(`USD${NBSP}100.00`);
    },
  );

  it.each(['ar-EG', 'he', 'fa'])(
    'names another currency in %s, which reads right to left',
    (locale) => {
      const { formatCurrency, formatCurrencyWithMinThreshold } =
        createFormatters({
          locale,
          currencyDisplay: 'narrowSymbol',
          userCurrency: 'EUR',
        });

      expect(formatCurrency(-1234.5, 'USD')).toContain('US$');
      expect(formatCurrencyWithMinThreshold(0.001, 'USD')).toContain('US$');
    },
  );

  it.each([
    { currencyDisplay: 'code' as const, expected: `USD${NBSP}100.00` },
    { currencyDisplay: 'name' as const, expected: '100.00 US dollars' },
  ])(
    'leaves formatters set to show a $currencyDisplay alone',
    ({ currencyDisplay, expected }) => {
      const { formatCurrency } = createFormatters({
        locale: 'en',
        currencyDisplay,
        userCurrency: 'CAD',
      });

      expect(formatCurrency(100, 'USD')).toBe(expected);
    },
  );

  it('names another currency when the formatters set no display', () => {
    const { formatCurrency } = createFormatters({
      locale: 'en',
      userCurrency: 'CAD',
    });

    expect(formatCurrency(100, 'USD')).toBe('US$100.00');
    expect(formatCurrency(100, 'CAD')).toBe('CA$100.00');
    expect(formatCurrency(100, 'ARS')).toBe(`ARS${NBSP}100.00`);
  });

  it.each(['', '   '])(
    'treats a blank userCurrency (%j) as not set',
    (blank) => {
      const { formatCurrency } = createFormatters({
        locale: 'en',
        currencyDisplay: 'narrowSymbol',
        userCurrency: blank,
      });

      expect(formatCurrency(100, 'USD')).toBe('$100.00');
      expect(formatCurrency(100, 'CAD')).toBe('$100.00');
    },
  );

  it('ignores spaces around userCurrency', () => {
    const { formatCurrency } = createFormatters({
      locale: 'en',
      currencyDisplay: 'narrowSymbol',
      userCurrency: ' cad ',
    });

    expect(formatCurrency(100, 'CAD')).toBe('$100.00');
    expect(formatCurrency(100, 'USD')).toBe('US$100.00');
  });

  describe('without userCurrency', () => {
    it('formats as before', () => {
      const plain = createFormatters({ locale: 'en' });
      const narrow = createFormatters({
        locale: 'en',
        currencyDisplay: 'narrowSymbol',
      });

      expect(plain.formatCurrency(100, 'USD')).toBe('$100.00');
      expect(plain.formatCurrency(100, 'CAD')).toBe('CA$100.00');
      expect(plain.formatCurrency(100, 'JPY')).toBe('¥100');
      expect(narrow.formatCurrency(100, 'USD')).toBe('$100.00');
      expect(narrow.formatCurrency(100, 'CAD')).toBe('$100.00');
    });
  });
});
