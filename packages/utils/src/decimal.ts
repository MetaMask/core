/**
 * An exact decimal number: `units * 10^-scale`, where `scale` is never
 * negative. Built on native `BigInt`, so arithmetic on human-readable amounts
 * stays exact without floats.
 */
export type Decimal = { units: bigint; scale: number };

/** Largest exponent or shift accepted, so `10n ** n` stays cheap. */
const MAX_DECIMAL_PLACES = 1000;

const DECIMAL_PATTERN = /^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/iu;
const HEX_PATTERN = /^0x[\da-f]+$/iu;

/**
 * Parse a decimal string. Accepts a sign, a fraction, an exponent (`"1e-18"`)
 * and a hex integer (`"0x1f"`). Anything else, including `"NaN"`,
 * `"Infinity"` and empty strings, returns `undefined`.
 *
 * @param value - The string to parse.
 * @returns The exact decimal, or `undefined` when the string is not one.
 */
export function parseDecimal(value: string): Decimal | undefined {
  if (HEX_PATTERN.test(value)) {
    return { units: BigInt(value), scale: 0 };
  }

  const match = DECIMAL_PATTERN.exec(value);
  if (!match) {
    return undefined;
  }

  const [, sign, integerPart, fractionPart = '', exponentPart] = match;
  if (integerPart === '' && fractionPart === '') {
    return undefined;
  }

  const exponent = exponentPart === undefined ? 0 : Number(exponentPart);
  if (Math.abs(exponent) > MAX_DECIMAL_PLACES) {
    return undefined;
  }

  const digits = BigInt(`${integerPart}${fractionPart}`);
  const signedDigits = sign === '-' ? -digits : digits;
  const scale = fractionPart.length - exponent;

  if (scale < 0) {
    return { units: signedDigits * 10n ** BigInt(-scale), scale: 0 };
  }
  return { units: signedDigits, scale };
}

/**
 * Format a decimal as a plain string: no exponent, no trailing zeros, no
 * trailing dot, and no `-0`.
 *
 * @param value - The decimal to format.
 * @returns The plain decimal string, e.g. `"0.000000000000000001"`.
 */
export function formatDecimal(value: Decimal): string {
  const { units, scale } = value;
  const negative = units < 0n;
  const digits = (negative ? -units : units)
    .toString()
    .padStart(scale + 1, '0');
  const integerPart = digits.slice(0, digits.length - scale);
  const fractionStart = digits.length - scale;
  let fractionEnd = digits.length;
  while (fractionEnd > fractionStart && digits[fractionEnd - 1] === '0') {
    fractionEnd -= 1;
  }
  const fractionPart = digits.slice(fractionStart, fractionEnd);
  const body =
    fractionPart === '' ? integerPart : `${integerPart}.${fractionPart}`;

  return negative && body !== '0' ? `-${body}` : body;
}

/**
 * Multiply a decimal by `10^places`. Pass a negative `places` to divide.
 *
 * @param value - The decimal to shift.
 * @param places - The power of ten to multiply by. Must be an integer.
 * @returns The shifted decimal, or `undefined` if `places` is out of range.
 */
export function shiftDecimal(
  value: Decimal,
  places: number,
): Decimal | undefined {
  if (!Number.isInteger(places) || Math.abs(places) > MAX_DECIMAL_PLACES) {
    return undefined;
  }

  const scale = value.scale - places;
  if (scale >= 0) {
    return { units: value.units, scale };
  }
  return { units: value.units * 10n ** BigInt(-scale), scale: 0 };
}

/**
 * Add two decimals exactly.
 *
 * @param left - The first decimal.
 * @param right - The second decimal.
 * @returns The sum.
 */
export function addDecimal(left: Decimal, right: Decimal): Decimal {
  if (left.scale === right.scale) {
    return { units: left.units + right.units, scale: left.scale };
  }

  const scale = Math.max(left.scale, right.scale);
  return {
    units:
      left.units * 10n ** BigInt(scale - left.scale) +
      right.units * 10n ** BigInt(scale - right.scale),
    scale,
  };
}

/**
 * Round a decimal to a fixed number of fraction digits.
 *
 * @param value - The decimal to round.
 * @param places - The number of fraction digits to keep. Must be a
 * non-negative integer.
 * @param rounding - `"down"` truncates toward zero. `"half-up"` rounds to the
 * nearest value, with ties moving away from zero.
 * @returns The rounded decimal, with `places` as its scale when it was
 * larger.
 */
export function setDecimalPlaces(
  value: Decimal,
  places: number,
  rounding: 'down' | 'half-up',
): Decimal {
  if (value.scale <= places) {
    return value;
  }

  const divisor = 10n ** BigInt(value.scale - places);
  let units = value.units / divisor;

  if (rounding === 'half-up') {
    const remainder = value.units % divisor;
    const absoluteRemainder = remainder < 0n ? -remainder : remainder;
    if (absoluteRemainder * 2n >= divisor) {
      units += value.units < 0n ? -1n : 1n;
    }
  }

  return { units, scale: places };
}
