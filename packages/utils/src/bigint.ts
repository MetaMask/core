import { fromWei, numberToString } from './unitsConversion.js';
import type { EthereumUnit } from './unitsConversion.js';

export type SignedHex = `0x${string}` | `-0x${string}`;

const HEX_PREFIX_REGEX = /^-?0x/u;
const UPPERCASE_HEX_PREFIX_REGEX = /^-?0X/u;
const FRACTION_REGEX = /^([0-9]*[1-9]|0)(0*)/u;
const EXPONENT_REGEX = /e/iu;

/**
 * Performs a fast string split and returns the first item based on the divider.
 *
 * @param valueInput - Number or string to split.
 * @param divider - String delimiter to split on (default '.').
 * @returns The substring before the first occurrence of the divider.
 */
function fastSplit(valueInput: string | number, divider = '.'): string {
  const value =
    typeof valueInput === 'string' ? valueInput : valueInput.toString();
  const index = value.indexOf(divider);
  return index === -1 ? value : value.slice(0, index);
}

/**
 * Gets the absolute value of a BigInt.
 *
 * @param value - The BigInt value.
 * @returns The absolute value as a BigInt.
 */
export function bigIntAbs(value: bigint): bigint {
  return value < 0n ? -value : value;
}

/**
 * Checks whether a value is a `bigint`.
 *
 * @param value - The value to check.
 * @returns True if the value is a `bigint`.
 */
export function isBigInt(value: unknown): value is bigint {
  return typeof value === 'bigint';
}

/**
 * Prefixes a hex string with `'0x'` or `'-0x'` and returns it. Idempotent.
 * Normalizes uppercase `'0X'` / `'-0X'` prefixes to lowercase.
 *
 * @param str - The string to prefix.
 * @returns The prefixed hex string.
 */
export function addHexPrefix(str: string): SignedHex {
  if (typeof str !== 'string') {
    return str;
  }

  if (HEX_PREFIX_REGEX.test(str)) {
    return str as SignedHex;
  }

  if (UPPERCASE_HEX_PREFIX_REGEX.test(str)) {
    return str.replace('0X', '0x') as SignedHex;
  }

  if (str.startsWith('-')) {
    return `-0x${str.slice(1)}`;
  }

  return `0x${str}`;
}

/**
 * Null-safe conversion of a `bigint` to a `'0x'`- or `'-0x'`-prefixed hex
 * string.
 *
 * @param value - The `bigint` value to convert, or `null` / `undefined`.
 * @returns The prefixed hex string, or `null` / `undefined` unchanged.
 */
export function safeBigIntToHex(value: bigint): SignedHex;
export function safeBigIntToHex(value: null): null;
export function safeBigIntToHex(value: undefined): undefined;
export function safeBigIntToHex(
  value: bigint | null | undefined,
): SignedHex | null | undefined;
export function safeBigIntToHex(
  value: bigint | null | undefined,
): SignedHex | null | undefined {
  if (value === null || value === undefined) {
    return value;
  }
  return value < 0n ? `-0x${(-value).toString(16)}` : `0x${value.toString(16)}`;
}

/**
 * Safely converts a number, string, or `bigint` to a `bigint`, truncating
 * fractional parts and handling signed hex strings. Returns `0n` if conversion
 * fails.
 *
 * @param value - The value to convert.
 * @returns The converted `bigint`, or `0n` on invalid input.
 */
export function safeNumberToBigInt(
  value: number | string | bigint | null | undefined,
): bigint {
  if (typeof value === 'bigint') {
    return value;
  }
  if (value === null || value === undefined) {
    return 0n;
  }
  const safeValue = fastSplit(value.toString()) || '0';
  try {
    return BigInt(safeValue);
  } catch {
    try {
      // Per ECMA-262, BigInt(string) only accepts a leading sign on
      // decimal literals, so `BigInt('-0xff')` and `BigInt('-ff')` both
      // throw and land here. Add the missing prefix; for `-0x…` strip the
      // sign and negate to preserve full precision.
      const signedHex: string = addHexPrefix(safeValue);
      if (signedHex.startsWith('-0x')) {
        return -BigInt(signedHex.slice(1));
      }
      return BigInt(signedHex);
    } catch {
      return 0n;
    }
  }
}

/**
 * Converts a decimal value or `bigint` to a hexadecimal string (without `'0x'`
 * prefix, unless already `'0x'`-prefixed). Passes `null` and `undefined`
 * through unchanged.
 *
 * @param decimal - The decimal number, string, or `bigint` to convert.
 * @returns The hexadecimal string, or `null` / `undefined`.
 */
export function toHexadecimal(decimal: number | string | bigint): string;
export function toHexadecimal(decimal: null): null;
export function toHexadecimal(decimal: undefined): undefined;
export function toHexadecimal(
  decimal: number | string | bigint | null | undefined,
): string | null | undefined;
export function toHexadecimal(
  decimal: number | string | bigint | null | undefined,
): string | null | undefined {
  if (decimal === null || decimal === undefined) {
    return decimal;
  }
  if (typeof decimal === 'bigint') {
    return decimal.toString(16);
  }
  const decimalStr = typeof decimal === 'string' ? decimal : String(decimal);
  if (decimalStr.startsWith('0x')) {
    return decimalStr;
  }
  return BigInt(decimalStr).toString(16);
}

/**
 * Converts a numeric string in positive scientific notation (e.g. `"1e+21"`)
 * to a plain decimal string suitable for `BigInt` parsing, without going
 * through a JS float (which loses precision beyond 2^53).
 *
 * @param value - Numeric string, potentially in scientific notation.
 * @returns Plain decimal string.
 */
export function toDecimalString(value: string): string {
  if (!EXPONENT_REGEX.test(value)) {
    return value;
  }

  const [mantissa = '', rawExp = ''] = value.toLowerCase().split('e');
  const exponent = parseInt(rawExp, 10);

  if (Number.isNaN(exponent) || exponent < 0) {
    return value;
  }

  const [intPart = '', decPart = ''] = mantissa.split('.');
  const digits = intPart + decPart;
  const totalShift = intPart.length + exponent;

  return digits.padEnd(totalShift, '0').slice(0, totalShift);
}

/**
 * Converts a token minimal unit value to a human-readable decimal string.
 *
 * @param minimalInput - Token minimal unit to convert.
 * @param decimals - Number of token decimals.
 * @param isRounding - If true (default), converts `minimalInput` through
 * `Number` first (matching legacy mobile behavior). Pass `false` for exact
 * `BigInt` precision on large values.
 * @returns String containing the human-readable token amount.
 */
export function fromTokenMinimalUnit(
  minimalInput: number | string | bigint,
  decimals: number,
  isRounding = true,
): string {
  let normalizedInput: number | bigint;
  if (isRounding) {
    normalizedInput = Number(minimalInput);
  } else if (typeof minimalInput === 'string') {
    normalizedInput = BigInt(minimalInput);
  } else {
    normalizedInput = minimalInput;
  }

  const prefixedInput = addHexPrefix(normalizedInput.toString(16));
  let minimal = safeNumberToBigInt(prefixedInput);
  const negative = minimal < 0n;
  const base = 10n ** BigInt(decimals);

  if (negative) {
    minimal = bigIntAbs(minimal);
  }

  let fraction = (minimal % base).toString(10).padStart(decimals, '0');
  fraction = fraction.match(FRACTION_REGEX)?.[1] ?? '0';
  const whole = (minimal / base).toString(10);
  const value = `${whole}${fraction === '0' ? '' : `.${fraction}`}`;

  return negative ? `-${value}` : value;
}

/**
 * Converts a human-readable token amount to its minimal unit as a `bigint`.
 *
 * @param tokenValue - Human-readable token value to convert.
 * @param decimals - Number of token decimals.
 * @returns The token amount in minimal units as a `bigint`.
 */
export function toTokenMinimalUnit(
  tokenValue: number | string | bigint,
  decimals: number,
): bigint {
  const base = 10n ** BigInt(decimals);
  let value = numberToString(tokenValue);
  const negative = value.startsWith('-');
  if (negative) {
    value = value.slice(1);
  }
  if (value === '.') {
    throw new Error(
      `[number] while converting number ${tokenValue} to token minimal unit, invalid value`,
    );
  }

  const comps = value.split('.');
  if (comps.length > 2) {
    throw new Error(
      `[number] while converting number ${tokenValue} to token minimal unit, too many decimal points`,
    );
  }

  const whole = comps[0] === undefined || comps[0] === '' ? '0' : comps[0];
  let fraction = comps[1] ?? '';

  if (fraction.length > decimals) {
    throw new Error(
      `[number] while converting number ${tokenValue} to token minimal unit, too many decimal places`,
    );
  }

  fraction = fraction.padEnd(decimals, '0');

  const wholeBigInt = BigInt(whole);
  const fractionBigInt = fraction === '' ? 0n : BigInt(fraction);
  const tokenMinimal = wholeBigInt * base + fractionBigInt;

  return negative ? -tokenMinimal : tokenMinimal;
}

/**
 * Converts an Ethereum amount from the given unit to Gwei as a `bigint`.
 *
 * @param value - Value in wei to convert.
 * @param unit - Unit to convert from (default `'ether'`).
 * @returns The converted value in Gwei as a `bigint`.
 */
export function toGwei(
  value: number | string | bigint,
  unit: EthereumUnit = 'ether',
): bigint {
  const etherStr = fromWei(value, unit);
  const negative = etherStr.startsWith('-');
  const absStr = negative ? etherStr.slice(1) : etherStr;
  const [intPart = '0', fracPart = ''] = absStr.split('.');
  const paddedFrac = fracPart.padEnd(9, '0').slice(0, 9);
  const result = BigInt(intPart) * 1000000000n + BigInt(paddedFrac);
  return negative ? -result : result;
}
