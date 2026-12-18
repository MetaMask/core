/**
 * Coercion of EIP-712 atomic and dynamic values to the values that are encoded
 * for them. Both the encoder in `sign-typed-data.ts` and the normalization in
 * `typed-data-normalize.ts` use {@link coerceAtomicValue}, so that the values
 * that are displayed and validated are the values that are signed.
 */
import { padStart } from '@metamask/abi-utils/dist/utils/index.js';
import {
  bigIntToBytes,
  bytesToHex,
  hexToBytes,
  isStrictHexString,
  numberToBytes,
  remove0x,
} from '@metamask/byte-utils';

/**
 * A `0x`-prefixed, 20-byte hex address.
 */
const HEX_ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/u;

/**
 * The smallest value that does not fit in an `address`. EIP-712 encodes
 * addresses as `uint160`.
 */
const MAX_ADDRESS_VALUE = BigInt(2) ** BigInt(160);

/**
 * A decimal integer without leading zeros, plus signs or whitespace.
 */
const DECIMAL_INTEGER_PATTERN = /^(?:0|-?[1-9][0-9]*)$/u;

/**
 * A `0x`-prefixed hex integer of at most 32 bytes.
 */
const HEX_INTEGER_PATTERN = /^0x[0-9a-fA-F]{1,64}$/u;

/**
 * A `0x`-prefixed hex string with an even number of digits.
 */
const HEX_BYTES_PATTERN = /^0x(?:[0-9a-fA-F]{2})*$/u;

/**
 * A trimmed, non-empty string that `BigInt` parses without throwing.
 */
const BIG_INT_STRING_PATTERN =
  /^(?:[+-]?[0-9]+|0[xX][0-9a-fA-F]+|0[oO][0-7]+|0[bB][01]+)$/u;

/**
 * A Solidity `bytesN` type.
 */
const FIXED_BYTES_TYPE_PATTERN = /^bytes(?:[1-9]|[12][0-9]|3[0-2])$/u;

/**
 * A Solidity `intN` or `uintN` type.
 */
const INTEGER_TYPE_PATTERN = /^(?<unsigned>u?)int(?<length>[0-9]*)$/u;

/**
 * Check if a value is in the range accepted for an `intN` field.
 *
 * Note that this is not accurate, since the actual maximum value for signed
 * integers is `2 ^ (length - 1) - 1`, but this is required for backwards
 * compatibility with the old implementation.
 *
 * @param value - The value to check.
 * @param length - The bit length of the type.
 * @returns Whether the value is accepted for the type.
 */
export function isInSignedIntegerRange(value: bigint, length: number): boolean {
  const maxValue = getMaxIntegerValue(length);
  return value >= -maxValue && value <= maxValue;
}

/**
 * Get the maximum value of an unsigned integer with the given bit length.
 *
 * @param length - The bit length of the type.
 * @returns The maximum value.
 */
function getMaxIntegerValue(length: number): bigint {
  return BigInt(2) ** BigInt(length) - BigInt(1);
}

/**
 * Parse an address string to a `bigint`, in the same way as the old
 * `ethereumjs-abi` implementation, as described for `reallyStrangeAddressToBytes`
 * in `sign-typed-data.ts`.
 *
 * If a maximum value is given, parsing stops as soon as the absolute value
 * reaches it. Each character multiplies the value by 10 and adds at most 65448
 * or subtracts at most 48, so once the absolute value reaches 2^160, it cannot
 * fall back below it.
 *
 * @param address - The address to parse.
 * @param maxValue - The absolute value at which to stop parsing, if any.
 * @returns The parsed value, which can be negative for characters below `'0'`,
 * or `undefined` if the absolute value reaches `maxValue`.
 */
export function reallyStrangeAddressToBigInt(address: string): bigint;
export function reallyStrangeAddressToBigInt(
  address: string,
  maxValue: bigint,
): bigint | undefined;
export function reallyStrangeAddressToBigInt(
  address: string,
  maxValue?: bigint,
): bigint | undefined {
  let addressValue = BigInt(0);

  for (let i = 0; i < address.length; i++) {
    const character = BigInt(address.charCodeAt(i) - 48);
    addressValue *= BigInt(10);

    // 'a'
    if (character >= 49) {
      addressValue += character - BigInt(49) + BigInt(0xa);

      // 'A'
    } else if (character >= 17) {
      addressValue += character - BigInt(17) + BigInt(0xa);

      // '0' - '9'
    } else {
      addressValue += character;
    }

    if (
      maxValue !== undefined &&
      (addressValue >= maxValue || addressValue <= -maxValue)
    ) {
      return undefined;
    }
  }

  return addressValue;
}

/**
 * Coerce an `address` value to the `0x`-prefixed, 20-byte hex address that is
 * encoded for it.
 *
 * @param value - The value to coerce.
 * @returns The encoded address, or the value itself if it is already a hex
 * address or cannot be encoded as an address.
 */
function coerceAddress(value: unknown): unknown {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0
      ? bytesToHex(padStart(numberToBytes(value), 20))
      : value;
  }

  if (typeof value !== 'string' || HEX_ADDRESS_PATTERN.test(value)) {
    return value;
  }

  if (isStrictHexString(value)) {
    const digits = remove0x(value);

    if (digits.length === 40) {
      return `0x${digits}`;
    }

    return digits.length < 40
      ? `0x${digits.toLowerCase().padStart(40, '0')}`
      : value;
  }

  const addressValue = reallyStrangeAddressToBigInt(value, MAX_ADDRESS_VALUE);
  if (addressValue === undefined || addressValue < BigInt(0)) {
    return value;
  }

  return bytesToHex(padStart(bigIntToBytes(addressValue), 20));
}

/**
 * Parse a value to a `bigint` in the same way as the encoder of an integer
 * field.
 *
 * Signed fields are parsed with the `BigInt` constructor, which also accepts
 * booleans and arrays. Unsigned fields only accept numbers and strings.
 *
 * @param value - The value to parse.
 * @param signed - Whether the field is a signed integer field.
 * @returns The parsed value, or `undefined` if the value cannot be parsed.
 */
function parseIntegerValue(
  value: unknown,
  signed: boolean,
): bigint | undefined {
  if (typeof value === 'number') {
    return Number.isInteger(value) ? BigInt(value) : undefined;
  }

  if (typeof value === 'string') {
    // `BigInt` ignores the same leading and trailing whitespace as `trim`, and
    // parses an empty string as zero.
    const trimmedValue = value.trim();
    return trimmedValue === '' || BIG_INT_STRING_PATTERN.test(trimmedValue)
      ? BigInt(trimmedValue)
      : undefined;
  }

  if (signed && typeof value === 'boolean') {
    return BigInt(value);
  }

  if (signed && Array.isArray(value)) {
    return parseIntegerValue(String(value), signed);
  }

  return undefined;
}

/**
 * Coerce an `intN` or `uintN` value to the decimal string of the integer that
 * is encoded for it.
 *
 * Safe integer numbers, decimal strings without leading zeros and hex strings
 * of at most 32 bytes are not changed.
 *
 * @param type - The integer type.
 * @param value - The value to coerce.
 * @returns The decimal string of the encoded integer, or the value itself if it
 * is not changed or cannot be encoded for the type.
 */
function coerceInteger(type: string, value: unknown): unknown {
  const groups = type.match(INTEGER_TYPE_PATTERN)?.groups;
  const length = groups?.length ? Number(groups.length) : 256;

  if (!groups || length < 8 || length > 256 || length % 8 !== 0) {
    return value;
  }

  if (
    (typeof value === 'number' && Number.isSafeInteger(value)) ||
    (typeof value === 'string' &&
      (DECIMAL_INTEGER_PATTERN.test(value) || HEX_INTEGER_PATTERN.test(value)))
  ) {
    return value;
  }

  const signed = groups.unsigned === '';
  const integerValue = parseIntegerValue(value, signed);

  if (integerValue === undefined) {
    return value;
  }

  // Negative values are encoded as `int256`, so they must also fit in
  // `int256`, even though `isInSignedIntegerRange` accepts larger values for
  // `int256` fields.
  const isInRange = signed
    ? isInSignedIntegerRange(integerValue, length) &&
      integerValue >= -(BigInt(2) ** BigInt(255))
    : integerValue >= BigInt(0) && integerValue <= getMaxIntegerValue(length);

  return isInRange ? integerValue.toString(10) : value;
}

/**
 * Coerce a `bytesN` value to the hex string of the bytes that are encoded for
 * it.
 *
 * @param value - The value to coerce.
 * @returns The hex string of the encoded bytes, or the value itself if it is
 * already an even-length hex string or cannot be encoded as `bytesN`.
 */
function coerceFixedBytes(value: unknown): unknown {
  if (typeof value === 'number') {
    if (value < 0) {
      return '0x00';
    }

    if (!Number.isInteger(value)) {
      return value;
    }

    const bytes = bigIntToBytes(BigInt(value));
    return bytes.length <= 32 ? bytesToHex(bytes) : value;
  }

  if (
    typeof value !== 'string' ||
    HEX_BYTES_PATTERN.test(value) ||
    !isStrictHexString(value)
  ) {
    return value;
  }

  const bytes = hexToBytes(value);
  return bytes.length <= 32 ? bytesToHex(bytes) : value;
}

/**
 * Coerce a `bytes` value to the hex string of the bytes that are encoded for
 * it. Strings that are not hex strings are encoded as UTF-8 and are not
 * changed.
 *
 * @param value - The value to coerce.
 * @returns The hex string of the encoded bytes, or the value itself if it is
 * not changed or cannot be encoded as `bytes`.
 */
function coerceBytes(value: unknown): unknown {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0
      ? bytesToHex(numberToBytes(value))
      : value;
  }

  if (
    typeof value !== 'string' ||
    HEX_BYTES_PATTERN.test(value) ||
    !isStrictHexString(value)
  ) {
    return value;
  }

  return bytesToHex(hexToBytes(value));
}

/**
 * Coerce a value of an atomic or dynamic type to the value that is encoded for
 * it. This is the single source of truth for the values that are encoded by
 * `encodeField` in `sign-typed-data.ts` and returned by
 * `TypedDataUtils.normalizeTypedData`, through `typed-data-normalize.ts`.
 *
 * Values that are already in a canonical format, and values that cannot be
 * encoded for the type, are returned unchanged.
 *
 * The types are matched more strictly than by the `startsWith` checks of
 * `encodeField`, on purpose. Types that only the encoder accepts, such as
 * `bytes0`, `bytes33` and `int7`, are encoded for backwards compatibility, but
 * their values are not coerced, so they are not changed by
 * `normalizeTypedData`.
 *
 * @param type - The type of the value.
 * @param value - The value to coerce.
 * @returns The coerced value.
 */
export function coerceAtomicValue(type: string, value: unknown): unknown {
  if (type === 'address') {
    return coerceAddress(value);
  }

  if (type === 'bytes') {
    return coerceBytes(value);
  }

  if (FIXED_BYTES_TYPE_PATTERN.test(type)) {
    return coerceFixedBytes(value);
  }

  if (INTEGER_TYPE_PATTERN.test(type)) {
    return coerceInteger(type, value);
  }

  if (type === 'string' && value === null) {
    return '';
  }

  return value;
}
