import { describe, expect, it } from 'vitest';

import { createFormatters } from './create-formatters.js';
import { FORMATTING_RULES } from './formatting-rules.js';
import type { FormattingRule } from './formatting-rules.js';

const format = ({ locale, userCurrency, call }: FormattingRule): string => {
  const formatters = createFormatters({
    locale,
    currencyDisplay: 'narrowSymbol',
    userCurrency,
  });
  switch (call.format) {
    case 'formatNumber':
      return formatters.formatNumber(call.value);
    case 'formatDateTime':
      return formatters.formatDateTime(call.value, { timeZone: 'UTC' });
    default:
      return formatters[call.format](call.value, call.currency);
  }
};

const openRows = FORMATTING_RULES.filter((row) => row.status === 'open');

describe('FORMATTING_RULES', () => {
  it.each(FORMATTING_RULES)('$status: $rule ($locale)', (row) => {
    expect(format(row)).toBe(row.expected);
  });

  it.each(openRows)('open: "$rule" ($locale) has a question', (row) => {
    expect(row.question).toBeDefined();
  });
});
