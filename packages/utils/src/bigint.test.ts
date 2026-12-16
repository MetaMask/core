import { BigNumber } from 'bignumber.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  addHexPrefix,
  balanceToFiatNumber,
  bigIntAbs,
  signedBigIntToHex,
  calculateEthFeeForMultiLayer,
  conversionUtil,
  convertDecimalToPercentage,
  dotAndCommaDecimalFormatter,
  fastSplit,
  fiatNumberToTokenMinimalUnit,
  fiatNumberToWei,
  formatAmountWithThreshold,
  formatValueToMatchTokenDecimals,
  fromTokenMinimalUnit,
  fromTokenMinimalUnitString,
  handleWeiNumber,
  signedHexToBigInt,
  isBigInt,
  isDecimal,
  isNumber,
  isNumberValue,
  isNumberScientificNotationWhenString,
  isPrefixedFormattedHexString,
  isZeroValue,
  limitToMaximumDecimalPlaces,
  localizeLargeNumber,
  MINIMUM_DISPLAY_THRESHOLD,
  normalizeToDotDecimal,
  renderFromTokenMinimalUnit,
  renderFromWei,
  renderSmallNumber,
  renderNumber,
  renderToGwei,
  renderWei,
  safeBigIntToHex,
  safeNumberToBigInt,
  toBigInt,
  toBigNumber,
  toDecimalString,
  toGwei,
  toHexadecimal,
  toTokenMinimalUnit,
  weiToFiatNumber,
} from './bigint.js';
import { fromWei, toWei } from './unitsConversion.js';

describe('Number utils :: signedBigIntToHex', () => {
  it('signedBigIntToHex', () => {
    expect(signedBigIntToHex(BigInt('1337'))).toBe('0x539');
  });

  it('prefixes negative values as -0x… (not 0x-…)', () => {
    expect(signedBigIntToHex(-1n)).toBe('-0x1');
    expect(signedBigIntToHex(-255n)).toBe('-0xff');
  });
});

describe('BigNumber global isolation', () => {
  it('does not mutate the global BigNumber DECIMAL_PLACES default', () => {
    expect(BigNumber.config().DECIMAL_PLACES).toBe(20);
  });
});

describe('Number utils :: fromWei', () => {
  it('fromWei using number', () => {
    expect(fromWei(1337)).toBe('0.000000000000001337');
  });

  it('fromWei using string', () => {
    expect(fromWei('1337')).toBe('0.000000000000001337');
  });

  it('fromWei using BN number', () => {
    expect(fromWei(BigInt('1337'))).toBe('0.000000000000001337');
  });
  it('defaults to 0 when called with no arguments', () => {
    expect(fromWei()).toBe('0');
  });
});

describe('Number utils :: toWei', () => {
  it('toWei using number', () => {
    expect(toWei(1337).toString()).toBe('1337000000000000000000');
    //wei representation of 0.000000000000001337 ether
    expect(toWei(1.337e-15).toString()).toBe('1337');
    expect(toWei(0.000000000000001337).toString()).toBe('1337');
    //wei representation of 1337000000000000000 ether
    expect(toWei(1.337e18).toString()).toBe(
      '1337000000000000000000000000000000000',
    );
    expect(toWei(1337000000000000000).toString()).toBe(
      '1337000000000000000000000000000000000',
    );
  });

  it('toWei using string', () => {
    expect(toWei('1337').toString()).toBe('1337000000000000000000');
    //wei representation of 0.000000000000001337 ether
    expect(toWei('0.000000000000001337').toString()).toBe('1337');
    //wei representation of 1337000000000000000 ether
    expect(toWei('1337000000000000000').toString()).toBe(
      '1337000000000000000000000000000000000',
    );

    // expect errors when passing numbers as strings in scientific notation
    // since `ethjs-unit` doesn't support it
    expect(() => toWei('1.337e18')).toThrow(Error);
    expect(() => toWei('1.337e-15')).toThrow(Error);
  });

  it('toWei using BigInt', () => {
    expect(toWei(BigInt(1337)).toString()).toBe('1337000000000000000000');

    // BigInt does not support decimals
    expect(() => toWei(BigInt(1.337e-15)).toString()).toThrow(Error);
    // BigInt(1.337e18) converts exactly to 1337000000000000000n (no precision loss)
    expect(toWei(BigInt(1.337e18))).toStrictEqual(
      BigInt('1337000000000000000000000000000000000'),
    );
  });
});

describe('Number utils :: fromTokenMinimalUnit', () => {
  it('fromTokenMinimalUnit using number', () => {
    expect(fromTokenMinimalUnit(1337, 6)).toBe('0.001337');
    expect(fromTokenMinimalUnit(1337, 0)).toBe('1337');
    expect(fromTokenMinimalUnit(1337, 18)).toBe('0.000000000000001337');
  });

  it('fromTokenMinimalUnit using string', () => {
    expect(fromTokenMinimalUnit('1337', 6)).toBe('0.001337');
    expect(fromTokenMinimalUnit('1337', 0)).toBe('1337');
    expect(fromTokenMinimalUnit('1337', 18)).toBe('0.000000000000001337');
  });

  it('fromTokenMinimalUnit using BN number', () => {
    expect(fromTokenMinimalUnit(BigInt('1337'), 6)).toBe('0.001337');
    expect(fromTokenMinimalUnit(BigInt('1337'), 0)).toBe('1337');
    expect(fromTokenMinimalUnit(BigInt('1337'), 18)).toBe(
      '0.000000000000001337',
    );
  });

  it('fromTokenMinimalUnit using exp number', () => {
    expect(fromTokenMinimalUnit(1e22, 6)).toBe('10000000000000000');
    expect(fromTokenMinimalUnit(1e2, 6)).toBe('0.0001');
    expect(fromTokenMinimalUnit(1e16, 6)).toBe('10000000000');
    expect(fromTokenMinimalUnit(1e18, 18)).toBe('1');
  });

  it('rounds number by default', () => {
    expect(fromTokenMinimalUnit(BigInt('1000000000000000000'), 18)).toBe('1');
    expect(fromTokenMinimalUnit(BigInt('10000000000000000000'), 18)).toBe('10');
    expect(fromTokenMinimalUnit(BigInt('100000000000000000000'), 18)).toBe(
      '100',
    );
    expect(fromTokenMinimalUnit(BigInt('1000000000000000000000'), 18)).toBe(
      '1000',
    );
    expect(fromTokenMinimalUnit(BigInt('10000000000000000000000'), 18)).toBe(
      '10000',
    );

    // test decimal greater than 30,000
    expect(fromTokenMinimalUnit(BigInt('50000000000000000000000'), 18)).toBe(
      '49999.999999999995805696',
    );

    // test decimal less than 1e-14
    expect(
      fromTokenMinimalUnit(signedHexToBigInt('576129d2d21d64a5'), 18),
    ).toBe('6.296359739485676544');
  });

  it('does not round number if isRounding is false', () => {
    expect(fromTokenMinimalUnit(BigInt('1000000000000000000'), 18, false)).toBe(
      '1',
    );
    expect(
      fromTokenMinimalUnit(BigInt('10000000000000000000'), 18, false),
    ).toBe('10');
    expect(
      fromTokenMinimalUnit(BigInt('100000000000000000000'), 18, false),
    ).toBe('100');
    expect(
      fromTokenMinimalUnit(BigInt('1000000000000000000000'), 18, false),
    ).toBe('1000');
    expect(
      fromTokenMinimalUnit(BigInt('10000000000000000000000'), 18, false),
    ).toBe('10000');

    // test decimal greater than 30,000
    expect(
      fromTokenMinimalUnit(BigInt('50000000000000000000000'), 18, false),
    ).toBe('50000');

    // test decimal less than 1e-14
    expect(
      fromTokenMinimalUnit(signedHexToBigInt('576129d2d21d64a5'), 18, false),
    ).toBe('6.296359739485676709');
  });

  it('correctly converts string input when isRounding is false', () => {
    expect(fromTokenMinimalUnit('1337', 6, false)).toBe('0.001337');
    expect(fromTokenMinimalUnit('1337', 0, false)).toBe('1337');
    expect(fromTokenMinimalUnit('1337', 18, false)).toBe(
      '0.000000000000001337',
    );
    expect(fromTokenMinimalUnit('1000000000000000000', 18, false)).toBe('1');
    expect(fromTokenMinimalUnit('1000000', 6, false)).toBe('1');
  });
});

describe('Number utils :: fromTokenMinimalUnitString', () => {
  it('fromTokenMinimalUnit using number', () => {
    const wrongTypeInput = 1337 as unknown as string;
    expect(() => fromTokenMinimalUnitString(wrongTypeInput, 6)).toThrow(
      'minimalInput must be a string',
    );
    expect(() => fromTokenMinimalUnitString(wrongTypeInput, 0)).toThrow(
      'minimalInput must be a string',
    );
    expect(() => fromTokenMinimalUnitString(wrongTypeInput, 18)).toThrow(
      'minimalInput must be a string',
    );
  });

  it.each([
    ['1337', 6, '0.001337'],
    ['1337', 0, '1337'],
    ['1337', 18, '0.000000000000001337'],
    ['123456', 5, '1.23456'],
    ['1234560000000000000', 18, '1.23456'],
    ['1000000000000000000', 18, '1'],
    ['1', 18, '0.000000000000000001'],
    ['0', 18, '0'],
    ['123456789', 5, '1234.56789'],
    ['1234567890000000000987654321', 18, '1234567890.000000000987654321'],
    [
      '10000000000000000000000000000001',
      18,
      '10000000000000.000000000000000001',
    ],
    ['10000000000000000000000000000000', 18, '10000000000000'],
    ['3900229504248293869', 18, '3.900229504248293869'],
    ['92836465327282987373728723', 18, '92836465.327282987373728723'],
    ['6123512631253', 16, '0.0006123512631253'],
    ['92836465327282987373728723', 0, '92836465327282987373728723'],
    [
      '9283646532728212312312312312312987373728723',
      32,
      '92836465327.28212312312312312312987373728723',
    ],
    ['-1234560000000000000', 18, '-1.23456'],
    ['-1000000000000000000', 18, '-1'],
    ['-1', 18, '-0.000000000000000001'],
    ['-0', 18, '0'],
    ['-123456789', 5, '-1234.56789'],
    ['-1234567890000000000987654321', 18, '-1234567890.000000000987654321'],
    [
      '-10000000000000000000000000000001',
      18,
      '-10000000000000.000000000000000001',
    ],
    ['-10000000000000000000000000000000', 18, '-10000000000000'],
    ['-3900229504248293869', 18, '-3.900229504248293869'],
    ['-92836465327282987373728723', 18, '-92836465.327282987373728723'],
    ['-6123512631253', 16, '-0.0006123512631253'],
    ['-92836465327282987373728723', 0, '-92836465327282987373728723'],
    [
      '-9283646532728212312312312312312987373728723',
      32,
      '-92836465327.28212312312312312312987373728723',
    ],
  ] as const)(
    'converts %s with %i decimals to %s',
    (input, decimals, expected) => {
      expect(fromTokenMinimalUnitString(input, decimals)).toStrictEqual(
        expected,
      );
    },
  );
});

describe('Number utils :: toTokenMinimalUnit', () => {
  it('toTokenMinimalUnit using number', () => {
    expect(toTokenMinimalUnit(1337, 6)).toStrictEqual(BigInt('1337000000'));
    expect(toTokenMinimalUnit(1337, 0)).toStrictEqual(BigInt('1337'));
    expect(toTokenMinimalUnit(1337.1, 1)).toStrictEqual(BigInt('13371'));
  });

  it('toTokenMinimalUnit using string', () => {
    expect(toTokenMinimalUnit('1337', 6)).toStrictEqual(BigInt('1337000000'));
    expect(toTokenMinimalUnit('1337', 0)).toStrictEqual(BigInt('1337'));
    expect(toTokenMinimalUnit('1337.1', 2)).toStrictEqual(BigInt('133710'));
  });

  it('toTokenMinimalUnit using BN number', () => {
    expect(toTokenMinimalUnit(BigInt('1337'), 0)).toStrictEqual(BigInt('1337'));
    expect(toTokenMinimalUnit(BigInt('1337'), 6)).toStrictEqual(
      BigInt('1337000000'),
    );
  });

  it('toTokenMinimalUnit using invalid inputs', () => {
    expect(() => toTokenMinimalUnit('0.0.0', 0)).toThrow(
      'too many decimal points',
    );
    expect(() => toTokenMinimalUnit('.', 0)).toThrow('invalid value');
    expect(() => toTokenMinimalUnit('0.0001', 0)).toThrow(
      'too many decimal places',
    );
  });
});

describe('Number utils :: renderSmallNumber', () => {
  it('returns "< 0.00001" for tiny positive values', () => {
    expect(renderSmallNumber(0.000001)).toBe('< 0.00001');
    expect(renderSmallNumber(0.000009999)).toBe('< 0.00001');
  });

  it('rounds to the given decimal places', () => {
    expect(renderSmallNumber(1.123456, 3)).toBe('1.123');
    expect(renderSmallNumber(1.6789, 2)).toBe('1.68');
  });

  it('returns whole numbers as-is', () => {
    expect(renderSmallNumber(42)).toBe('42');
    expect(renderSmallNumber(0)).toBe('0');
  });

  it('handles negative values normally', () => {
    expect(renderSmallNumber(-0.5, 2)).toBe('-0.5');
  });

  it('defaults to 5 decimal places', () => {
    expect(renderSmallNumber(1.1234567)).toBe('1.12346');
  });
});

describe('Number utils :: formatAmountWithThreshold', () => {
  it('shows threshold string for positive values below MINIMUM_DISPLAY_THRESHOLD', () => {
    expect(formatAmountWithThreshold(0.000001)).toBe(
      `< ${MINIMUM_DISPLAY_THRESHOLD}`,
    );
    expect(formatAmountWithThreshold(0.000009999)).toBe(
      `< ${MINIMUM_DISPLAY_THRESHOLD}`,
    );
  });

  it('does not use threshold when value equals or exceeds MINIMUM_DISPLAY_THRESHOLD', () => {
    expect(formatAmountWithThreshold(MINIMUM_DISPLAY_THRESHOLD)).toBe(
      '0.00001',
    );
    expect(formatAmountWithThreshold(0.1)).toBe('0.1');
    expect(formatAmountWithThreshold(1.5)).toBe('1.5');
  });

  it('caps decimal places via limitToMaximumDecimalPlaces', () => {
    expect(formatAmountWithThreshold(1.123456789, 5)).toBe('1.12346');
    expect(formatAmountWithThreshold(1.123456789, 2)).toBe('1.12');
    expect(formatAmountWithThreshold(42, 5)).toBe('42');
  });

  it('uses default maxDecimalPlaces of 5 when omitted', () => {
    expect(formatAmountWithThreshold(3.14159265)).toBe('3.14159');
  });

  it('formats zero without threshold', () => {
    expect(formatAmountWithThreshold(0)).toBe('0');
  });

  it('formats negative values without threshold branch', () => {
    expect(formatAmountWithThreshold(-0.000001)).toBe('0');
    expect(formatAmountWithThreshold(-1.234, 2)).toBe('-1.23');
  });

  it('returns raw NaN for NaN input (parity with legacy)', () => {
    const result = formatAmountWithThreshold(Number.NaN);
    expect(typeof result).toBe('number');
    expect(Number.isNaN(result)).toBe(true);
  });
});

describe('Number utils :: renderFromTokenMinimalUnit', () => {
  it('renderFromTokenMinimalUnit using number', () => {
    expect(renderFromTokenMinimalUnit(1337, 6)).toBe('0.00134');
    expect(renderFromTokenMinimalUnit(1337, 0)).toBe('1337');
    expect(renderFromTokenMinimalUnit(1337, 10)).toBe('< 0.00001');
    expect(renderFromTokenMinimalUnit(0, 10)).toBe('0');
  });

  it('renderFromTokenMinimalUnit using string', () => {
    expect(renderFromTokenMinimalUnit('1337', 6)).toBe('0.00134');
    expect(renderFromTokenMinimalUnit('1337', 0)).toBe('1337');
    expect(renderFromTokenMinimalUnit('1337', 10)).toBe('< 0.00001');
    expect(renderFromTokenMinimalUnit('0', 10)).toBe('0');
  });

  it('renderFromTokenMinimalUnit using BN number', () => {
    expect(renderFromTokenMinimalUnit(BigInt('1337'), 0)).toBe('1337');
    expect(renderFromTokenMinimalUnit(BigInt('1337'), 6)).toBe('0.00134');
    expect(renderFromTokenMinimalUnit(BigInt('1337'), 10)).toBe('< 0.00001');
    expect(renderFromTokenMinimalUnit(BigInt('0'), 10)).toBe('0');
  });
});

describe('Number utils :: renderFromWei', () => {
  it('renderFromWei using number', () => {
    expect(renderFromWei(133700000000000000)).toBe('0.1337');
    expect(renderFromWei(1337)).toBe('< 0.00001');
    expect(renderFromWei(0)).toBe('0');
  });

  it('renderFromWei using string', () => {
    expect(renderFromWei('133700000000000000')).toBe('0.1337');
    expect(renderFromWei('1337')).toBe('< 0.00001');
    expect(renderFromWei('0')).toBe('0');
  });

  it('renderFromWei using BN number', () => {
    expect(renderFromWei(BigInt('133700000000000000'))).toBe('0.1337');
    expect(renderFromWei(BigInt('1337'))).toBe('< 0.00001');
    expect(renderFromWei(BigInt('0'))).toBe('0');
  });
});

describe('Number utils :: localizeLargeNumber', () => {
  let i18n: { t: (k: string) => string };

  beforeEach(() => {
    i18n = {
      t: vi.fn((key: string) => {
        const translations: Record<string, string> = {
          'token.trillion_abbreviation': 'T',
          'token.billion_abbreviation': 'B',
          'token.million_abbreviation': 'M',
          'token.thousand_abbreviation': 'K',
        };
        return translations[key] ?? key;
      }),
    };
  });

  it('localizes numbers in the trillions correctly', () => {
    const number = 1500000000000;
    const result = localizeLargeNumber(i18n, number);
    expect(result).toBe('1.50T');
    expect(i18n.t).toHaveBeenCalledWith('token.trillion_abbreviation');
  });

  it('localizes numbers in the billions correctly', () => {
    const number = 1500000000;
    const result = localizeLargeNumber(i18n, number);
    expect(result).toBe('1.50B');
    expect(i18n.t).toHaveBeenCalledWith('token.billion_abbreviation');
  });

  it('localizes numbers in the millions correctly', () => {
    const number = 1500000;
    const result = localizeLargeNumber(i18n, number);
    expect(result).toBe('1.50M');
    expect(i18n.t).toHaveBeenCalledWith('token.million_abbreviation');
  });

  it('formats numbers below one million correctly', () => {
    const number = 123456.789;
    const result = localizeLargeNumber(i18n, number);
    expect(result).toBe('123456.79');
    expect(i18n.t).not.toHaveBeenCalled();
  });

  it('handles exact boundary conditions correctly', () => {
    const trillion = 1000000000000;
    const billion = 1000000000;
    const million = 1000000;

    expect(localizeLargeNumber(i18n, trillion)).toBe('1.00T');
    expect(i18n.t).toHaveBeenCalledWith('token.trillion_abbreviation');

    expect(localizeLargeNumber(i18n, billion)).toBe('1.00B');
    expect(i18n.t).toHaveBeenCalledWith('token.billion_abbreviation');

    expect(localizeLargeNumber(i18n, million)).toBe('1.00M');
    expect(i18n.t).toHaveBeenCalledWith('token.million_abbreviation');
  });

  it('includes K suffix for thousands when includeK is true', () => {
    const number = 150000;
    const result = localizeLargeNumber(i18n, number, { includeK: true });
    expect(result).toBe('150.00K');
    expect(i18n.t).toHaveBeenCalledWith('token.thousand_abbreviation');
  });

  it('does not include K suffix for thousands when includeK is false (default)', () => {
    const number = 150000;
    const result = localizeLargeNumber(i18n, number);
    expect(result).toBe('150000.00');
    expect(i18n.t).not.toHaveBeenCalled();
  });

  it('supports custom decimals option', () => {
    const number = 1500000;
    const result = localizeLargeNumber(i18n, number, { decimals: 1 });
    expect(result).toBe('1.5M');
  });

  it('supports includeK with custom decimals', () => {
    const number = 150000;
    const result = localizeLargeNumber(i18n, number, {
      includeK: true,
      decimals: 0,
    });
    expect(result).toBe('150K');
  });
});

describe('Number utils :: signedHexToBigInt', () => {
  it('signedHexToBigInt', () => {
    expect(Number(signedHexToBigInt('0x539'))).toBe(1337);
  });
  it('handles non-string values', () => {
    const newBN = BigInt(1);
    expect(signedHexToBigInt(newBN)).toBe(newBN);
  });
  it('returns BigInt(0) for an empty string', () => {
    expect(signedHexToBigInt('')).toBe(BigInt(0));
  });
  it('parses negative hex strings produced by signedBigIntToHex', () => {
    expect(signedHexToBigInt('-0x1')).toBe(-1n);
    expect(signedHexToBigInt('-0xff')).toBe(-255n);
  });
  it('round-trips negative values through signedBigIntToHex → signedHexToBigInt', () => {
    const values = [-1n, -255n, -1337n, -1000000000000000000n];
    for (const value of values) {
      expect(signedHexToBigInt(signedBigIntToHex(value))).toBe(value);
    }
  });
});

describe('Number utils :: signedBigIntToHex negatives', () => {
  it('formats negative values without going through addHexPrefix', () => {
    expect(signedBigIntToHex(-0n)).toBe('0x0');
    expect(signedBigIntToHex(-1n)).toBe('-0x1');
    expect(signedBigIntToHex(-255n)).toBe('-0xff');
    expect(signedBigIntToHex(-1000000000000000000n)).toBe('-0xde0b6b3a7640000');
  });
});

describe('Number utils :: toBigInt', () => {
  it('hex converts a hex string to bigint', () => {
    expect(toBigInt.hex('0x539')).toBe(BigInt(1337));
  });
  it('hex converts a non-prefixed hex string to bigint', () => {
    expect(toBigInt.hex('ff')).toBe(BigInt(255));
  });
});

describe('Number utils :: isBigInt', () => {
  it('isBigInt', () => {
    const notABN = '0x539';
    expect(isBigInt(notABN)).toBe(false);
    expect(isBigInt(BigInt(1337))).toBe(true);
  });
});

describe('Number utils :: isDecimal', () => {
  it('isDecimal', () => {
    expect(isDecimal('0.1')).toBe(true);
    expect(isDecimal('0.0')).toBe(true);
    expect(isDecimal('0.0000010001')).toBe(true);
    expect(isDecimal('.0000010001')).toBe(true);
    expect(isDecimal('1.0001')).toBe(true);
    expect(isDecimal('1')).toBe(true);
    expect(isDecimal('1-')).toBe(false);
    expect(isDecimal('.1.')).toBe(false);
    expect(isDecimal('..1')).toBe(false);
  });
});

describe('Number utils :: weiToFiatNumber', () => {
  it('weiToFiatNumber', () => {
    const wei = toWei('1');
    expect(weiToFiatNumber(wei, 0.1234512345)).toStrictEqual(0.12345);
    expect(weiToFiatNumber(wei, 0.5)).toStrictEqual(0.5);
    expect(weiToFiatNumber(wei, 0.111112)).toStrictEqual(0.11111);
  });

  it('weiToFiatNumber decimals', () => {
    const wei = toWei('1');
    expect(weiToFiatNumber(wei, 0.1234512345, 1)).toStrictEqual(0.1);
    expect(weiToFiatNumber(wei, 0.5, 2)).toStrictEqual(0.5);
    expect(weiToFiatNumber(wei, 0.111112, 3)).toStrictEqual(0.111);
  });
});

describe('Number utils :: handleWeiNumber', () => {
  it('weiToFiatNumber', () => {
    expect(handleWeiNumber('1.123')).toBe('1.123');
    expect(handleWeiNumber('1')).toBe('1');
    expect(handleWeiNumber('1.01')).toBe('1.01');
    expect(handleWeiNumber('1.111111111111111111')).toBe(
      '1.111111111111111111',
    );
    expect(handleWeiNumber('1.1111111111111111112222')).toBe(
      '1.111111111111111111',
    );
  });
});

describe('Number utils :: fiatNumberToWei', () => {
  it('fiatNumberToWei', () => {
    const one = safeNumberToBigInt(Math.pow(10, 18));
    const ten = safeNumberToBigInt(Math.pow(10, 19));
    const decimal = safeNumberToBigInt(Math.pow(10, 17));
    const aThird = safeNumberToBigInt('0x4a03ce68d215534');
    expect(fiatNumberToWei('0.1234512345', 0.1234512345)).toStrictEqual(one);
    expect(fiatNumberToWei('0.5', 0.5)).toStrictEqual(one);
    expect(fiatNumberToWei('100', 10)).toStrictEqual(ten);
    expect(fiatNumberToWei('1', 10)).toStrictEqual(decimal);
    expect(fiatNumberToWei('1', 3)).toStrictEqual(aThird);
  });

  it('returns BigInt zero when fiat value is zero', () => {
    expect(fiatNumberToWei('0', 10)).toStrictEqual(BigInt(0));
    expect(fiatNumberToWei(0, 10)).toStrictEqual(BigInt(0));
  });

  it('returns BigInt zero when conversion rate is zero', () => {
    expect(fiatNumberToWei('100', 0)).toStrictEqual(BigInt(0));
  });

  it('returns BigInt zero when result would be Infinity', () => {
    expect(fiatNumberToWei(Infinity, 1)).toStrictEqual(BigInt(0));
  });

  it('returns BigInt zero when result would be -Infinity', () => {
    expect(fiatNumberToWei(-Infinity, 1)).toStrictEqual(BigInt(0));
    expect(fiatNumberToWei(-1, Number.MIN_VALUE)).toStrictEqual(BigInt(0));
  });

  it('returns BigInt zero when result is NaN', () => {
    expect(fiatNumberToWei(NaN, 1)).toStrictEqual(BigInt(0));
  });
});

describe('Number utils :: fiatNumberToTokenMinimalUnit', () => {
  it.each([
    ['100', 10, 10, 18, '1000000000000000000'],
    ['123', 8, 1, 3, '15375'],
    ['300', 21, 3, 12, '4761904761904'],
    ['1111.111', 18, 3, 16, '205761296296296300'],
    ['9.999', 3, 7, 4, '4761'],
    ['100', 8.11, 2.17, 10, '56822378925'],
  ])(
    'converts fiat %s at rates %s and %s to %s decimals of token minimal units',
    (fiat, conversionRate, exchangeRate, decimals, expected) => {
      expect(
        fiatNumberToTokenMinimalUnit(
          fiat,
          conversionRate,
          exchangeRate,
          decimals,
        ),
      ).toStrictEqual(safeNumberToBigInt(expected));
    },
  );
});

describe('Number utils :: balanceToFiatNumber', () => {
  it('balanceToFiatNumber', () => {
    expect(balanceToFiatNumber(0.1, 0.1, 0.1)).toStrictEqual(0.001);
    expect(balanceToFiatNumber(0.0001, 0.1, 0.1)).toBe(0);
  });
});

describe('toHexadecimal', () => {
  it('converts string and number to hexadecimal', () => {
    expect(toHexadecimal('001')).toBe('1');
    expect(toHexadecimal('0x01')).toBe('0x01');
    expect(toHexadecimal(2)).toBe('2');
    expect(toHexadecimal(1232)).toBe('4d0');
    expect(
      toHexadecimal('123456789012345678901234567890123456789012345678'),
    ).toBe('159ffe6f22fd5cc42c524df6fd5e28d0de38f34e');
  });

  it('returns null for null', () => {
    expect(toHexadecimal(null)).toBeNull();
  });
});

describe('Number utils :: fastSplit', () => {
  it('splits on the divider character', () => {
    expect(fastSplit('1650000007.7')).toBe('1650000007');
    expect(fastSplit('1650000007')).toBe('1650000007');
    expect(fastSplit('test string', ' ')).toBe('test');
  });

  it('returns empty string when divider is at position 0', () => {
    expect(fastSplit('.123')).toBe('');
  });

  it('returns the whole string when divider is absent', () => {
    expect(fastSplit('123')).toBe('123');
    expect(fastSplit('nodot', '.')).toBe('nodot');
  });

  it('returns everything before divider when divider is at end', () => {
    expect(fastSplit('123.')).toBe('123');
  });
});

describe('Number utils :: safeNumberToBigInt', () => {
  it.each([
    ['positive decimal string', '1650000007.7', BigInt('1650000007')],
    ['positive decimal number', 1650000007.7, BigInt('1650000007')],
    ['positive integer string', '16500', BigInt('16500')],
    ['positive integer number', 16500, BigInt('16500')],
    ['negative decimal string', '-1650000007.7', BigInt('-1650000007')],
    ['negative decimal number', -1650000007.7, BigInt('-1650000007')],
    ['negative integer string', '-16500', BigInt('-16500')],
    ['negative integer number', -16500, BigInt('-16500')],
    ['positive hex without prefix', '75BCD15', BigInt('123456789')],
    ['positive hex with 0x prefix', '0x75BCD15', BigInt('123456789')],
    ['negative hex without prefix', '-75BCD15', BigInt('-123456789')],
    ['negative hex with -0x prefix', '-0x75BCD15', BigInt('-123456789')],
    ['decimal zero string', '0', BigInt('0')],
    ['hex zero', '0x0', BigInt('0')],
    ['invalid hex string', '0xNaN', BigInt('0')],
    ['NaN', NaN, BigInt('0')],
  ] as const)('safely converts %s to BigInt', (_label, input, expected) => {
    expect(safeNumberToBigInt(input as number | string)).toBe(expected);
  });

  it('preserves full precision for large negative hex values beyond Number.MAX_SAFE_INTEGER', () => {
    // 0x20000000000001 = 2^53 + 1, which would lose precision via parseInt
    const largeNegativeHex = '-0x20000000000001';
    expect(safeNumberToBigInt(largeNegativeHex)).toBe(
      -BigInt('0x20000000000001'),
    );
  });

  it('preserves full precision for very large negative hex values', () => {
    const veryLargeNegativeHex = '-0xffffffffffffffffffffffff';
    expect(safeNumberToBigInt(veryLargeNegativeHex)).toBe(
      -BigInt('0xffffffffffffffffffffffff'),
    );
  });
});

describe('Number utils :: isNumber', () => {
  it('returns true for valid number strings', () => {
    expect(isNumber('1650.7')).toBe(true);
    expect(isNumber('1000')).toBe(true);
    expect(isNumber('0.0001')).toBe(true);
    expect(isNumber('0001')).toBe(true);
    expect(isNumber('1')).toBe(true);
  });

  it('returns false for invalid number strings', () => {
    expect(isNumber('..7')).toBe(false);
    expect(isNumber('1..1')).toBe(false);
    expect(isNumber('0..')).toBe(false);
    expect(isNumber('a.0001')).toBe(false);
    expect(isNumber('00a01')).toBe(false);
    expect(isNumber('1,.')).toBe(false);
    expect(isNumber('1,')).toBe(false);
    expect(isNumber('.')).toBe(false);
    expect(isNumber('a¡1')).toBe(false);
    expect(isNumber('.01')).toBe(false);
    expect(isNumber(undefined)).toBe(false);
    expect(isNumber(null)).toBe(false);
  });
});

describe('Number utils :: isNumberValue', () => {
  it('returns true for valid number types', () => {
    expect(isNumberValue(1650.7)).toBe(true);
    expect(isNumberValue(1000)).toBe(true);
    expect(isNumberValue(0.0001)).toBe(true);
    expect(isNumberValue(-0.0001)).toBe(true);
    expect(isNumberValue(1)).toBe(true);
    expect(isNumberValue(1e-10)).toBe(true);
  });

  it('returns true for valid number string types', () => {
    expect(isNumberValue('1650.7')).toBe(true);
    expect(isNumberValue('1000')).toBe(true);
    expect(isNumberValue('.01')).toBe(true);
    expect(isNumberValue('0.0001')).toBe(true);
    expect(isNumberValue('0001')).toBe(true);
    expect(isNumberValue('-0.0001')).toBe(true);
    expect(isNumberValue('1')).toBe(true);
    expect(isNumberValue('1e-10')).toBe(true);
  });

  it('returns false for invalid number values', () => {
    expect(isNumberValue('..7')).toBe(false);
    expect(isNumberValue('1..1')).toBe(false);
    expect(isNumberValue('0..')).toBe(false);
    expect(isNumberValue('a.0001')).toBe(false);
    expect(isNumberValue('00a01')).toBe(false);
    expect(isNumberValue('1,.')).toBe(false);
    expect(isNumberValue('1,')).toBe(false);
    expect(isNumberValue('.')).toBe(false);
    expect(isNumberValue('a¡1')).toBe(false);
    expect(isNumberValue(undefined)).toBe(false);
    expect(isNumberValue(null)).toBe(false);
  });
});

describe('Number utils :: normalizeToDotDecimal', () => {
  it.each([
    ['9,336822', '9.336822'],
    ['1.234,56', '1234.56'],
    ['1,234.56', '1234.56'],
    ['1,234,567.89', '1234567.89'],
    ['12,34', '12.34'],
    ['12.34', '12.34'],
    ['123', '123'],
    ['-1,234.56', '-1234.56'],
    ['-1.234,56', '-1234.56'],
    ['$1,234.56', '1234.56'],
    ['  1.5  ', '1.5'],
    ['', ''],
  ] as const)('normalizes %p to %p', (input, expected) => {
    expect(normalizeToDotDecimal(input)).toBe(expected);
  });

  it('coerces null and undefined to zero string', () => {
    expect(normalizeToDotDecimal(null as unknown as string)).toBe('0');
    expect(normalizeToDotDecimal(undefined as unknown as string)).toBe('0');
  });

  it('accepts number input', () => {
    expect(normalizeToDotDecimal(0)).toBe('0');
    expect(normalizeToDotDecimal(1.25)).toBe('1.25');
    expect(normalizeToDotDecimal(1234)).toBe('1234');
  });

  it('strips characters that are not digits, separators, or sign', () => {
    expect(normalizeToDotDecimal('€\u00a01.234,56')).toBe('1234.56');
    expect(normalizeToDotDecimal('abc')).toBe('');
  });
});

describe('Number utils :: dotAndCommaDecimalFormatter', () => {
  it('returns the number unchanged when it contains no dot or comma', () => {
    expect(dotAndCommaDecimalFormatter('1650')).toBe('1650');
  });
  it('returns the number unchanged when it contains a dot', () => {
    expect(dotAndCommaDecimalFormatter('1650.7')).toBe('1650.7');
  });
  it('replaces the comma with a decimal when it contains a dot', () => {
    expect(dotAndCommaDecimalFormatter('1650,7')).toBe('1650.7');
  });
});

describe('Number utils :: isNumberScientificNotationWhenString', () => {
  it('isNumberScientificNotationWhenString passing number', () => {
    expect(isNumberScientificNotationWhenString(1.337e-6)).toBe(false);
    expect(isNumberScientificNotationWhenString(1.337e-7)).toBe(true);
    expect(isNumberScientificNotationWhenString(1.337e20)).toBe(false);
    expect(isNumberScientificNotationWhenString(1.337e21)).toBe(true);

    expect(isNumberScientificNotationWhenString(0.000001337)).toBe(false);
    expect(isNumberScientificNotationWhenString(0.0000001337)).toBe(true);
    expect(isNumberScientificNotationWhenString(133700000000000000000)).toBe(
      false,
    );
    expect(isNumberScientificNotationWhenString(1337000000000000000000)).toBe(
      true,
    );
  });

  it('returns false when a non-number is passed to isNumberScientificNotationWhenString', () => {
    expect(isNumberScientificNotationWhenString('1.337e-6')).toBe(false);
    expect(isNumberScientificNotationWhenString('1.337e-7')).toBe(false);
    expect(isNumberScientificNotationWhenString('1.337e20')).toBe(false);
    expect(isNumberScientificNotationWhenString('1.337e21')).toBe(false);
  });
});

describe('Number utils :: toDecimalString', () => {
  it.each([
    ['1e+21', '1000000000000000000000'],
    ['1.234e+17', '123400000000000000'],
    ['1.4e+18', '1400000000000000000'],
    ['1.6e+21', '1600000000000000000000'],
    ['4.2e+17', '420000000000000000'],
    ['1000000', '1000000'],
    // Verifies no float precision loss — Number() would corrupt this to 10000000000000000000000
    ['9999999999999999999999', '9999999999999999999999'],
  ])('converts %s to %s', (input, expected) => {
    expect(toDecimalString(input)).toStrictEqual(expected);
  });
});

describe('Number utils :: calculateEthFeeForMultiLayer', () => {
  it('returns ethFee if multiLayerL1FeeTotal is falsy', () => {
    expect(
      calculateEthFeeForMultiLayer({
        multiLayerL1FeeTotal: null,
        ethFee: 0.000001,
      }),
    ).toBe(0.000001);
  });

  it('returns a new ETH fee which includes a multiLayerL1FeeTotal fee', () => {
    expect(
      calculateEthFeeForMultiLayer({
        multiLayerL1FeeTotal: 'ce37bdd0b8b8',
        ethFee: 0.000001,
      }),
    ).toBe('0.000227739');
  });
});

describe('Number utils :: limitToMaximumDecimalPlaces', () => {
  it('limits a num to a max decimal places (5)', () => {
    expect(limitToMaximumDecimalPlaces(0.001050172)).toBe('0.00105');
  });

  it('limits a num to 3 decimal places', () => {
    expect(limitToMaximumDecimalPlaces(0.001000172)).toBe('0.001');
  });

  it('does not add any decimal places for a whole number', () => {
    expect(limitToMaximumDecimalPlaces(5)).toBe('5');
  });

  it('returns the raw NaN number when num is NaN (parity with legacy)', () => {
    const result = limitToMaximumDecimalPlaces(Number.NaN);
    expect(typeof result).toBe('number');
    expect(Number.isNaN(result)).toBe(true);
  });

  it('returns the raw num when maxDecimalPlaces is NaN (parity with legacy)', () => {
    const result = limitToMaximumDecimalPlaces(1.234, Number.NaN);
    expect(typeof result).toBe('number');
    expect(result).toBe(1.234);
  });
});

describe('Number utils :: isZeroValue', () => {
  it('returns true for 0', () => {
    expect(isZeroValue(0)).toBe(true);
  });
  it('returns true for hexadecimal string 0x0', () => {
    expect(isZeroValue('0x0')).toBe(true);
  });
  it('returns true for hexadecimal integer literal 0x0', () => {
    expect(isZeroValue(0x0)).toBe(true);
  });
  it('returns true for BN zero value', () => {
    expect(isZeroValue(BigInt('0'))).toBe(true);
  });
});

describe('Number utils :: formatValueToMatchTokenDecimals', () => {
  it('returns a formatted value when submitted decimals is 0', () => {
    expect(formatValueToMatchTokenDecimals('1.0', 0)).toBe('1');
  });
  it('returns the value unchanged when value is null', () => {
    expect(formatValueToMatchTokenDecimals(null, 18)).toBeNull();
  });
  it('returns the value unchanged when decimal is undefined', () => {
    expect(formatValueToMatchTokenDecimals('1', undefined)).toBe('1');
  });
  it('returns the value unchanged when decimal is null', () => {
    expect(formatValueToMatchTokenDecimals('1', null)).toBe('1');
  });
  it('returns the value unchanged when decimal is not a number', () => {
    expect(formatValueToMatchTokenDecimals('1', 'a')).toBe('1');
  });
  it('returns the value unchanged when value decimal count is at or below the submitted decimal', () => {
    expect(formatValueToMatchTokenDecimals('1.2348', 4)).toBe('1.2348');
  });
  it('truncates the value when value decimal count exceeds the submitted decimal', () => {
    expect(formatValueToMatchTokenDecimals('1.234567', 4)).toBe('1.2346');
  });
});

describe('Number utils :: safeBigIntToHex', () => {
  it('returns hex string', () => {
    expect(safeBigIntToHex(BigInt('255'))).toBe('0xff');
  });

  it.each([undefined, null])(
    'returns original value if input is %s',
    (value) => {
      expect(safeBigIntToHex(value)).toBe(value);
    },
  );
});

describe('Number utils :: addHexPrefix', () => {
  it('returns a non-string value unchanged', () => {
    expect(addHexPrefix(42 as unknown as string)).toBe(42);
  });

  it('is idempotent for already lowercase 0x-prefixed strings', () => {
    expect(addHexPrefix('0x1a2b')).toBe('0x1a2b');
  });

  it('is idempotent for already lowercase -0x-prefixed strings', () => {
    expect(addHexPrefix('-0x1a2b')).toBe('-0x1a2b');
  });

  it('normalizes uppercase 0X prefix to lowercase 0x', () => {
    expect(addHexPrefix('0X1A2B')).toBe('0x1A2B');
  });

  it('normalizes uppercase -0X prefix to lowercase -0x', () => {
    expect(addHexPrefix('-0X1A2B')).toBe('-0x1A2B');
  });

  it('prepends 0x to a plain hex string', () => {
    expect(addHexPrefix('1a2b')).toBe('0x1a2b');
  });

  it('prepends -0x to a negative hex string without prefix', () => {
    expect(addHexPrefix('-1a2b')).toBe('-0x1a2b');
  });
});

describe('Number utils :: renderWei', () => {
  it('returns "0" for null', () => {
    expect(renderWei(null)).toBe('0');
  });
  it('returns "0" for undefined', () => {
    expect(renderWei(undefined)).toBe('0');
  });
  it('returns "0" for BigInt(0)', () => {
    expect(renderWei(BigInt(0))).toBe('0');
  });
  it('converts a bigint wei value back to its wei string', () => {
    expect(renderWei(BigInt('1000000000000000000'))).toBe(
      '1000000000000000000',
    );
  });
  it('handles small wei values', () => {
    expect(renderWei(BigInt(1337))).toBe('1337');
  });
});

describe('Number utils :: renderNumber', () => {
  it('returns integer strings longer than 5 characters unchanged', () => {
    expect(renderNumber('123456789')).toBe('123456789');
  });

  it('returns integer strings of 5 characters or fewer unchanged', () => {
    expect(renderNumber('12345')).toBe('12345');
  });

  it('returns the full number when there is no decimal point', () => {
    expect(renderNumber('1')).toBe('1');
  });

  it('trims to 5 decimal places when a decimal point is present', () => {
    expect(renderNumber('1.123456789')).toBe('1.12345');
  });

  it('keeps numbers with 5 or fewer decimal places intact', () => {
    expect(renderNumber('1.123')).toBe('1.123');
  });
});

describe('Number utils :: toGwei', () => {
  it('converts whole-number ether to gwei', () => {
    expect(toGwei(BigInt('1000000000000000000'))).toBe(1000000000n);
  });

  it('converts fractional ether wei value to gwei without throwing', () => {
    // 1e17 wei = 0.1 ether = 100000000 gwei
    expect(toGwei(BigInt('100000000000000000'))).toBe(100000000n);
  });

  it('converts a wei value that produces a decimal ether string without throwing', () => {
    // 1337000000000 wei = 0.000001337 ether = 1337 gwei
    expect(toGwei(BigInt('1337000000000'))).toBe(1337n);
  });

  it('handles negative wei values', () => {
    expect(toGwei(BigInt('-1000000000000000000'))).toBe(-1000000000n);
  });

  it('returns 0n for zero input', () => {
    expect(toGwei(BigInt('0'))).toBe(0n);
  });
});

describe('Number utils :: fromTokenMinimalUnit with high decimals', () => {
  it('handles decimals = 21 without throwing', () => {
    expect(
      fromTokenMinimalUnit(BigInt('1000000000000000000000'), 21, false),
    ).toBe('1');
  });

  it('handles decimals = 36 without throwing', () => {
    expect(
      fromTokenMinimalUnit(
        BigInt('1000000000000000000000000000000000000'),
        36,
        false,
      ),
    ).toBe('1');
  });
});

describe('Number utils :: toTokenMinimalUnit with high decimals', () => {
  it('handles decimals = 21 without throwing', () => {
    expect(toTokenMinimalUnit('1', 21)).toBe(BigInt('1000000000000000000000'));
  });

  it('handles decimals = 36 without throwing', () => {
    expect(toTokenMinimalUnit('1', 36)).toBe(
      BigInt('1000000000000000000000000000000000000'),
    );
  });

  it('handles negative values and leading decimal point', () => {
    expect(toTokenMinimalUnit('-1.5', 6)).toBe(-1500000n);
    expect(toTokenMinimalUnit('.5', 6)).toBe(500000n);
  });
});

describe('Number utils :: toBigNumber', () => {
  it('converts hex, dec, and BN inputs', () => {
    expect(toBigNumber.hex('0x10').toString(10)).toBe('16');
    expect(toBigNumber.hex('10').toString(10)).toBe('16');
    expect(toBigNumber.dec('42').toString(10)).toBe('42');
    expect(toBigNumber.BN(255n).toString(10)).toBe('255');
  });
});

describe('Number utils :: renderToGwei', () => {
  it('converts wei to gwei in render format', () => {
    expect(renderToGwei('1000000000000000000')).toBe(1000000000);
    expect(renderToGwei('1000000000', 'gwei')).toBe(1000000000);
  });
});

describe('Number utils :: isPrefixedFormattedHexString', () => {
  it('returns true for valid 0x-prefixed non-zero hex strings', () => {
    expect(isPrefixedFormattedHexString('0x1')).toBe(true);
    expect(isPrefixedFormattedHexString('0xabc123')).toBe(true);
  });

  it('returns false for invalid hex strings or non-strings', () => {
    expect(isPrefixedFormattedHexString('0x0')).toBe(false);
    expect(isPrefixedFormattedHexString('0x01')).toBe(false);
    expect(isPrefixedFormattedHexString('abc')).toBe(false);
    expect(isPrefixedFormattedHexString(123)).toBe(false);
    expect(isPrefixedFormattedHexString(123n)).toBe(false);
  });
});

describe('Number utils :: conversionUtil', () => {
  it('converts across denominations and numeric bases', () => {
    expect(
      conversionUtil('1', {
        fromNumericBase: 'dec',
        toNumericBase: 'hex',
        fromDenomination: 'ETH',
        toDenomination: 'WEI',
      }),
    ).toBe('de0b6b3a7640000');

    expect(
      conversionUtil('1000000000', {
        fromNumericBase: 'dec',
        toNumericBase: 'BN',
        fromDenomination: 'GWEI',
        toDenomination: 'GWEI',
      }),
    ).toBe('3b9aca00');

    expect(
      conversionUtil('', {
        fromNumericBase: 'dec',
        toNumericBase: 'dec',
        fromDenomination: 'ETH',
        toDenomination: 'ETH',
      }),
    ).toBe('0');
  });

  it('applies conversionRate, invertConversionRate, and numberOfDecimals', () => {
    expect(
      conversionUtil('1', {
        fromNumericBase: 'dec',
        toNumericBase: 'dec',
        fromDenomination: 'ETH',
        toDenomination: 'ETH',
        fromCurrency: 'ETH',
        toCurrency: 'USD',
        conversionRate: 2000,
        numberOfDecimals: 2,
      }),
    ).toBe('2000');

    expect(
      conversionUtil('2000', {
        fromNumericBase: 'dec',
        toNumericBase: 'dec',
        fromDenomination: 'ETH',
        toDenomination: 'ETH',
        fromCurrency: 'USD',
        toCurrency: 'ETH',
        conversionRate: 2000,
        invertConversionRate: true,
      }),
    ).toBe('1');
  });

  it('throws when converting currencies without a conversionRate', () => {
    expect(() =>
      conversionUtil('1', {
        fromNumericBase: 'dec',
        toNumericBase: 'dec',
        fromDenomination: 'ETH',
        toDenomination: 'ETH',
        fromCurrency: 'ETH',
        toCurrency: 'USD',
      }),
    ).toThrow(
      'Converting from ETH to USD requires a conversionRate, but one was not provided',
    );
  });
});

describe('Number utils :: convertDecimalToPercentage', () => {
  it('formats valid decimals as percentages', () => {
    expect(convertDecimalToPercentage(0.1234)).toBe('12.34%');
    expect(convertDecimalToPercentage(1)).toBe('100.00%');
  });

  it('throws for invalid inputs', () => {
    expect(() => convertDecimalToPercentage(NaN)).toThrow(
      'Input must be a valid number',
    );
    expect(() =>
      convertDecimalToPercentage('0.5' as unknown as number),
    ).toThrow('Input must be a valid number');
  });
});

describe('Number utils :: edge cases for remaining branches', () => {
  it('covers bigIntAbs for positive and negative values', () => {
    expect(bigIntAbs(5n)).toBe(5n);
    expect(bigIntAbs(-5n)).toBe(5n);
  });

  it('covers weiToFiatNumber with NaN conversionRate', () => {
    expect(weiToFiatNumber('1000000000000000000', NaN)).toBe(0);
  });

  it('covers fiatNumberToTokenMinimalUnit with numeric fiat', () => {
    expect(fiatNumberToTokenMinimalUnit(100, 100, 1, 18)).toBe(
      1000000000000000000n,
    );
  });

  it('covers isDecimal and fastSplit with numeric inputs', () => {
    expect(isDecimal(123.45)).toBe(true);
    expect(fastSplit(123.45)).toBe('123');
  });

  it('covers toDecimalString with negative or invalid exponents', () => {
    expect(toDecimalString('1e-5')).toBe('1e-5');
    expect(toDecimalString('1eabc')).toBe('1eabc');
  });

  it('covers safeNumberToBigInt with bigint and empty string', () => {
    expect(safeNumberToBigInt(42n)).toBe(42n);
    expect(safeNumberToBigInt('')).toBe(0n);
  });

  it('covers toHexadecimal with bigint input', () => {
    expect(toHexadecimal(255n)).toBe('ff');
  });

  it('covers calculateEthFeeForMultiLayer with default ethFee', () => {
    expect(
      calculateEthFeeForMultiLayer({
        multiLayerL1FeeTotal: '0xde0b6b3a7640000',
        ethFee: undefined as unknown as number,
      }),
    ).toBe('1');
  });

  it('covers isZeroValue with null, undefined, and object stringifying to 0x0', () => {
    expect(isZeroValue(null as unknown as number)).toBe(false);
    expect(isZeroValue(undefined as unknown as number)).toBe(false);
    expect(isZeroValue({ toString: () => '0x0' } as unknown as string)).toBe(
      true,
    );
  });

  it('covers formatValueToMatchTokenDecimals with integer input', () => {
    expect(formatValueToMatchTokenDecimals('100', 2)).toBe('100');
  });
});
