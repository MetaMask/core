/**
 * Approved formatting examples. Each row is a rule people signed off on, and
 * the tests check the formatters against it, so a row is both test data and
 * the written record of what correct output is.
 *
 * `status: 'open'` rows record today's output for a question that is not
 * decided yet. Deciding it means changing `expected` and the code together.
 * Spaces that locale data prints as no-break spaces are written as `\u00a0`
 * and `\u202f`, so a reviewer can see them.
 */
export type FormattingRule = {
  /** The rule this row proves, in plain words. */
  rule: string;
  /** The formatter locale. */
  locale: string;
  /** The currency the user picked in Settings, if any. */
  userCurrency?: string;
  /** The formatter to call and its input. */
  call: FormattingRuleCall;
  /** The output people approved, or today's output for an open row. */
  expected: string;
  status: 'approved' | 'open';
  /** For an open row, the question to decide. */
  question?: string;
};

export type FormattingRuleCall =
  | {
      format:
        | 'formatCurrency'
        | 'formatCurrencyCompact'
        | 'formatCurrencyWithMinThreshold';
      value: number;
      currency: string;
    }
  | { format: 'formatNumber'; value: number }
  | { format: 'formatDateTime'; value: number };

const AMOUNT = 1234.5;
// 15 March 2024, 12:00 UTC.
const DATE = Date.UTC(2024, 2, 15, 12);

const currency = (
  value: number,
  code: string,
  format: Extract<
    FormattingRuleCall,
    { currency: string }
  >['format'] = 'formatCurrency',
): FormattingRuleCall => ({ format, value, currency: code });

export const FORMATTING_RULES: readonly FormattingRule[] = [
  // The user's own currency uses the narrow sign.
  {
    rule: "The user's currency uses the narrow sign",
    locale: 'en',
    userCurrency: 'USD',
    call: currency(AMOUNT, 'USD'),
    expected: '$1,234.50',
    status: 'approved',
  },
  {
    rule: "The user's currency uses the narrow sign",
    locale: 'en',
    userCurrency: 'CAD',
    call: currency(AMOUNT, 'CAD'),
    expected: '$1,234.50',
    status: 'approved',
  },
  {
    rule: "The user's currency uses the narrow sign",
    locale: 'de',
    userCurrency: 'EUR',
    call: currency(AMOUNT, 'EUR'),
    expected: '1.234,50\u00a0€',
    status: 'approved',
  },
  {
    rule: "The user's currency uses the narrow sign. JPY has no decimals",
    locale: 'ja',
    userCurrency: 'JPY',
    call: currency(AMOUNT, 'JPY'),
    expected: '￥1,235',
    status: 'approved',
  },

  // A fixed currency that differs from the user's names itself when its sign
  // is shared.
  {
    rule: 'A different currency with a shared sign names itself',
    locale: 'en',
    userCurrency: 'CAD',
    call: currency(AMOUNT, 'USD'),
    expected: 'US$1,234.50',
    status: 'approved',
  },
  {
    rule: 'A different currency with a shared sign names itself',
    locale: 'en',
    userCurrency: 'USD',
    call: currency(AMOUNT, 'CAD'),
    expected: 'CA$1,234.50',
    status: 'approved',
  },
  {
    rule: 'A different currency with a shared sign names itself',
    locale: 'en',
    userCurrency: 'EUR',
    call: currency(AMOUNT, 'USD'),
    expected: 'US$1,234.50',
    status: 'approved',
  },
  {
    rule: 'A different currency with a shared sign names itself',
    locale: 'de',
    userCurrency: 'EUR',
    call: currency(AMOUNT, 'USD'),
    expected: '1.234,50\u00a0US$',
    status: 'approved',
  },
  {
    rule: 'A different currency with a shared sign names itself',
    locale: 'fr',
    userCurrency: 'CAD',
    call: currency(AMOUNT, 'USD'),
    expected: '1\u202f234,50\u00a0$US',
    status: 'approved',
  },
  {
    rule: 'A different currency with a shared sign names itself',
    locale: 'en',
    userCurrency: 'CNY',
    call: currency(AMOUNT, 'JPY'),
    expected: 'JP¥1,235',
    status: 'approved',
  },
  {
    rule: 'A different currency with a shared sign names itself',
    locale: 'ja',
    userCurrency: 'CNY',
    call: currency(AMOUNT, 'JPY'),
    expected: 'JP¥1,235',
    status: 'approved',
  },
  {
    rule: 'A crypto display currency counts as a different currency',
    locale: 'en',
    userCurrency: 'ETH',
    call: currency(AMOUNT, 'USD'),
    expected: 'US$1,234.50',
    status: 'approved',
  },
  {
    rule: 'A shared sign with no named symbol shows the code',
    locale: 'en',
    userCurrency: 'USD',
    call: currency(AMOUNT, 'ARS'),
    expected: 'ARS\u00a01,234.50',
    status: 'approved',
  },
  {
    rule: "A currency printed with the user's own sign shows the code",
    locale: 'en',
    userCurrency: 'SEK',
    call: currency(AMOUNT, 'NOK'),
    expected: 'NOK\u00a01,234.50',
    status: 'approved',
  },
  {
    rule: 'A sign no other currency shares is never changed',
    locale: 'en',
    userCurrency: 'USD',
    call: currency(AMOUNT, 'EUR'),
    expected: '€1,234.50',
    status: 'approved',
  },

  // Tiny and large amounts.
  {
    rule: 'An amount below one cent shows the threshold with no space',
    locale: 'en',
    userCurrency: 'USD',
    call: currency(0.001, 'USD', 'formatCurrencyWithMinThreshold'),
    expected: '<$0.01',
    status: 'approved',
  },
  {
    rule: 'The threshold follows the shared-sign rule',
    locale: 'en',
    userCurrency: 'CAD',
    call: currency(0.001, 'USD', 'formatCurrencyWithMinThreshold'),
    expected: '<US$0.01',
    status: 'approved',
  },
  {
    rule: 'A tiny negative amount keeps its minus',
    locale: 'en',
    userCurrency: 'USD',
    call: currency(-0.004, 'USD', 'formatCurrencyWithMinThreshold'),
    expected: '-<$0.01',
    status: 'open',
    question: 'Is "-<$0.01" the form we want, or ">-$0.01"?',
  },
  {
    rule: 'Compact amounts follow the shared-sign rule',
    locale: 'en',
    userCurrency: 'CAD',
    call: currency(1_500_000, 'USD', 'formatCurrencyCompact'),
    expected: 'US$1.50M',
    status: 'approved',
  },
  {
    rule: 'Compact amounts drop forced zeros',
    locale: 'en',
    userCurrency: 'USD',
    call: currency(1_000_000, 'USD', 'formatCurrencyCompact'),
    expected: '$1.00M',
    status: 'open',
    question: 'Today compact always shows 2 decimals. Should this be "$1M"?',
  },

  // Regional locales. ADR 0043 says the locale comes from the app language,
  // never the location; these rows matter if the device region is added.
  {
    rule: 'A different currency with a shared sign names itself',
    locale: 'en-AU',
    userCurrency: 'AUD',
    call: currency(AMOUNT, 'USD'),
    expected: 'USD\u00a01,234.50',
    status: 'open',
    question:
      'The locale data names USD with its code here. Keep "USD 1,234.50" or force "US$1,234.50"?',
  },
  {
    rule: 'A different currency with a shared sign names itself',
    locale: 'es-MX',
    userCurrency: 'MXN',
    call: currency(AMOUNT, 'USD'),
    expected: 'USD\u00a01,234.50',
    status: 'open',
    question:
      'The locale data names USD with its code here. Keep "USD 1,234.50" or force "US$1,234.50"?',
  },

  // Numbers and dates.
  {
    rule: 'Numbers use the language layout',
    locale: 'de',
    call: { format: 'formatNumber', value: 1234567.5 },
    expected: '1.234.567,5',
    status: 'approved',
  },
  {
    rule: 'Times use the language clock',
    locale: 'de',
    call: { format: 'formatDateTime', value: DATE },
    expected: '15. März 2024, 12:00 PM',
    status: 'open',
    question:
      'Today every language gets a 12-hour clock. Should German show "15. März 2024, 12:00"?',
  },
];
