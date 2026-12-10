import { publicToAddress } from '@ethereumjs/util';
import { encode, encodePacked } from '@metamask/abi-utils';
import {
  getArrayType,
  getByteLength,
  getLength,
  isArrayType,
} from '@metamask/abi-utils/dist/parsers/index.js';
import { padStart } from '@metamask/abi-utils/dist/utils/index.js';
import {
  add0x,
  bigIntToBytes,
  bytesToHex,
  concatBytes,
  hasProperty,
  hexToBytes,
  isPlainObject,
  isStrictHexString,
  numberToBytes,
  remove0x,
  signedBigIntToBytes,
  stringToBytes,
} from '@metamask/byte-utils';
import { assert } from '@metamask/type-utils';
import { keccak256 } from 'ethereum-cryptography/keccak';

import {
  concatSig,
  ecsign,
  isNullish,
  legacyToBytes,
  recoverPublicKey,
} from './utils.js';

/**
 * This is the message format used for `V1` of `signTypedData`.
 */
export type TypedDataV1 = TypedDataV1Field[];

/**
 * This represents a single field in a `V1` `signTypedData` message.
 *
 * @property name - The name of the field.
 * @property type - The type of a field (must be a supported Solidity type).
 * @property value - The value of the field.
 */
export type TypedDataV1Field = {
  name: string;
  type: string;
  value: any;
};

/**
 * Represents the version of `signTypedData` being used.
 *
 * V1 is based upon [an early version of
 * EIP-712](https://github.com/ethereum/EIPs/pull/712/commits/21abe254fe0452d8583d5b132b1d7be87c0439ca)
 * that lacked some later security improvements, and should generally be neglected in favor of
 * later versions.
 *
 * V3 is based on EIP-712, except that arrays and recursive data structures are not supported.
 *
 * V4 is based on EIP-712, and includes full support of arrays and recursive data structures.
 */
export enum SignTypedDataVersion {
  V1 = 'V1',
  V3 = 'V3',
  V4 = 'V4',
}

export type MessageTypeProperty = {
  name: string;
  type: string;
};

export type MessageTypes = {
  // eslint-disable-next-line @typescript-eslint/naming-convention
  EIP712Domain: MessageTypeProperty[];
  [additionalProperties: string]: MessageTypeProperty[];
};

/**
 * This is the message format used for `signTypeData`, for all versions
 * except `V1`.
 *
 * @template T - The custom types used by this message.
 * @property types - The custom types used by this message.
 * @property primaryType - The type of the message.
 * @property domain - Signing domain metadata. The signing domain is the intended context for the
 * signature (e.g. the dapp, protocol, etc. that it's intended for). This data is used to
 * construct the domain seperator of the message.
 * @property domain.name - The name of the signing domain.
 * @property domain.version - The current major version of the signing domain.
 * @property domain.chainId - The chain ID of the signing domain.
 * @property domain.verifyingContract - The address of the contract that can verify the signature.
 * @property domain.salt - A disambiguating salt for the protocol.
 * @property message - The message to be signed.
 */
export type TypedMessage<T extends MessageTypes> = {
  types: T;
  primaryType: keyof T;
  domain: {
    name?: string;
    version?: string;
    chainId?: number;
    verifyingContract?: string;
    salt?: string | Uint8Array;
  };
  message: Record<string, unknown>;
};

export const TYPED_MESSAGE_SCHEMA = {
  type: 'object',
  properties: {
    types: {
      type: 'object',
      additionalProperties: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            type: { type: 'string' },
          },
          required: ['name', 'type'],
        },
      },
    },
    primaryType: { type: 'string' },
    domain: { type: 'object' },
    message: { type: 'object' },
  },
  required: ['types', 'primaryType', 'domain', 'message'],
};

/**
 * Validate that the given value is a valid version string.
 *
 * @param version - The version value to validate.
 * @param allowedVersions - A list of allowed versions. If omitted, all versions are assumed to be
 * allowed.
 */
function validateVersion(
  version: SignTypedDataVersion,
  allowedVersions?: SignTypedDataVersion[],
): void {
  if (!Object.keys(SignTypedDataVersion).includes(version)) {
    throw new Error(`Invalid version: '${version}'`);
  } else if (allowedVersions && !allowedVersions.includes(version)) {
    throw new Error(
      `SignTypedDataVersion not allowed: '${version}'. Allowed versions are: ${allowedVersions.join(
        ', ',
      )}`,
    );
  }
}

/**
 * Parse a string, number, or bigint value into a `Uint8Array`.
 *
 * @param type - The type of the value.
 * @param value - The value to parse.
 * @returns The parsed value.
 */
function parseNumber(type: string, value: string | number | bigint): bigint {
  assert(
    value !== null,
    `Unable to encode value: Invalid number. Expected a valid number value, but received "${value}".`,
  );

  const bigIntValue = BigInt(value);

  assert(
    isInSignedIntegerRange(bigIntValue, getLength(type)),
    `Unable to encode value: Number "${value}" is out of range for type "${type}".`,
  );

  return bigIntValue;
}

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
function isInSignedIntegerRange(value: bigint, length: number): boolean {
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
 * Normalize a value for the Solidity `bool` type. Only real booleans and the
 * exact strings `'true'` and `'false'` are accepted; anything else is rejected.
 *
 * The previous `Boolean(value)` implementation was a signing footgun: every
 * non-empty string is truthy, so a `bool` field supplied as the string
 * `'false'` was signed as `true` while UIs stringifying the raw value displayed
 * `'false'`. Rejecting ambiguous input keeps the signed value consistent with
 * what was requested.
 *
 * @param value - The value to normalize.
 * @returns The normalized boolean.
 * @throws If the value is not a boolean or the string `'true'` or `'false'`.
 */
function normalizeBool(value: unknown): boolean {
  if (typeof value === 'boolean') {
    return value;
  }

  if (value === 'true') {
    return true;
  }

  if (value === 'false') {
    return false;
  }

  throw new Error(
    `Unable to encode value: Invalid bool. Expected a boolean or the string "true" or "false", but received "${String(
      value,
    )}".`,
  );
}

/**
 * Parse an address string to a `Uint8Array`. The behaviour of this is quite
 * strange, in that it does not parse the address as hexadecimal string, nor as
 * UTF-8. It does some weird stuff with the string and char codes, and then
 * returns the result as a `Uint8Array`.
 *
 * This is based on the old `ethereumjs-abi` implementation, which essentially
 * calls `new BN(address, 10)` on the address string, the equivalent of calling
 * `parseInt(address, 10)` in JavaScript. This is not a valid way to parse an
 * address and would result in `NaN` in plain JavaScript, but it is the
 * behaviour of the old implementation, and so we must preserve it for backwards
 * compatibility.
 *
 * @param address - The address to parse.
 * @returns The parsed address.
 */
function reallyStrangeAddressToBytes(address: string): Uint8Array {
  return padStart(
    bigIntToBytes(reallyStrangeAddressToBigInt(address, 0, address.length)),
    20,
  );
}

/**
 * The maximum number of characters that {@link reallyStrangeAddressToBigInt}
 * parses one character at a time. Longer strings are split in halves.
 */
const REALLY_STRANGE_ADDRESS_MAX_CHUNK_LENGTH = 256;

/**
 * Parse (part of) an address string to a `bigint`, as described in
 * {@link reallyStrangeAddressToBytes}.
 *
 * Long strings are split in two halves, so that the cost of parsing does not
 * grow quadratically with the length of the string. The result is the same as
 * parsing the string one character at a time.
 *
 * @param address - The address to parse.
 * @param start - The index of the first character to parse.
 * @param end - The index after the last character to parse.
 * @returns The parsed value. This can be negative for characters below `'0'`.
 */
function reallyStrangeAddressToBigInt(
  address: string,
  start: number,
  end: number,
): bigint {
  if (end - start > REALLY_STRANGE_ADDRESS_MAX_CHUNK_LENGTH) {
    const middle = Math.floor((start + end) / 2);
    return (
      reallyStrangeAddressToBigInt(address, start, middle) *
        BigInt(10) ** BigInt(end - middle) +
      reallyStrangeAddressToBigInt(address, middle, end)
    );
  }

  let addressValue = BigInt(0);

  for (let i = start; i < end; i++) {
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
  }

  return addressValue;
}

/**
 * A `0x`-prefixed, 20-byte hex address.
 */
const HEX_ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/u;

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

  const addressValue = reallyStrangeAddressToBigInt(value, 0, value.length);
  if (addressValue < BigInt(0)) {
    return value;
  }

  const addressBytes = bigIntToBytes(addressValue);
  return addressBytes.length <= 20
    ? bytesToHex(padStart(addressBytes, 20))
    : value;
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
 * {@link encodeField} and returned by {@link normalizeTypedData}.
 *
 * Values that are already in a canonical format, and values that cannot be
 * encoded for the type, are returned unchanged.
 *
 * @param type - The type of the value.
 * @param value - The value to coerce.
 * @returns The coerced value.
 */
function coerceAtomicValue(type: string, value: unknown): unknown {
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

/**
 * Encode a single field.
 *
 * Values of atomic and dynamic types are first coerced with
 * {@link coerceAtomicValue}, so that the encoded value is the value returned by
 * {@link normalizeTypedData}.
 *
 * @param types - All type definitions.
 * @param name - The name of the field to encode.
 * @param type - The type of the field being encoded.
 * @param value - The value to encode.
 * @param version - The EIP-712 version the encoding should comply with.
 * @returns Encoded representation of the field.
 */
function encodeField(
  types: Record<string, MessageTypeProperty[]>,
  name: string,
  type: string,
  value: unknown,
  version: SignTypedDataVersion.V3 | SignTypedDataVersion.V4,
): [type: string, value: bigint | boolean | string | Uint8Array] {
  return encodeCoercedField(
    types,
    name,
    type,
    types[type] === undefined ? coerceAtomicValue(type, value) : value,
    version,
  );
}

/**
 * Encode a single field, after its value is coerced by {@link encodeField}.
 *
 * @param types - All type definitions.
 * @param name - The name of the field to encode.
 * @param type - The type of the field being encoded.
 * @param value - The value to encode.
 * @param version - The EIP-712 version the encoding should comply with.
 * @returns Encoded representation of the field.
 */
function encodeCoercedField(
  types: Record<string, MessageTypeProperty[]>,
  name: string,
  type: string,
  // TODO: constrain type on `value`
  value: any,
  version: SignTypedDataVersion.V3 | SignTypedDataVersion.V4,
): [type: string, value: bigint | boolean | string | Uint8Array] {
  validateVersion(version, [SignTypedDataVersion.V3, SignTypedDataVersion.V4]);

  if (types[type] !== undefined) {
    return [
      'bytes32',
      // TODO: return Uint8Array, remove string from return type
      version === SignTypedDataVersion.V4 && value == null // eslint-disable-line no-eq-null
        ? '0x0000000000000000000000000000000000000000000000000000000000000000'
        : keccak256(encodeData(type, value, types, version)),
    ];
  }

  // `function` is supported in `@metamask/abi-utils`, but not allowed by
  // EIP-712, so we throw an error here.
  if (type === 'function') {
    throw new Error('Unsupported or invalid type: "function"');
  }

  if (value === undefined) {
    throw new Error(`missing value for field ${name} of type ${type}`);
  }

  if (type === 'address') {
    if (typeof value === 'number') {
      return ['address', padStart(numberToBytes(value), 20)];
    } else if (isStrictHexString(value)) {
      return ['address', add0x(value)];
    } else if (typeof value === 'string') {
      return ['address', reallyStrangeAddressToBytes(value)];
    }
  }

  if (type === 'bool') {
    return ['bool', normalizeBool(value)];
  }

  if (type === 'bytes') {
    if (typeof value === 'number') {
      value = numberToBytes(value);
    } else if (isStrictHexString(value) || value === '0x') {
      value = hexToBytes(value);
    } else if (typeof value === 'string') {
      value = stringToBytes(value);
    }
    return ['bytes32', keccak256(value)];
  }

  if (type.startsWith('bytes') && type !== 'bytes' && !type.includes('[')) {
    if (typeof value === 'number') {
      if (value < 0) {
        return ['bytes32', new Uint8Array(32)];
      }

      return ['bytes32', bigIntToBytes(BigInt(value))];
    } else if (isStrictHexString(value)) {
      return ['bytes32', hexToBytes(value)];
    }

    return ['bytes32', value];
  }

  if (type.startsWith('int') && !type.includes('[')) {
    const bigIntValue = parseNumber(type, value);
    if (bigIntValue >= BigInt(0)) {
      return ['uint256', bigIntValue];
    }

    return ['int256', bigIntValue];
  }

  if (type === 'string') {
    if (typeof value === 'number') {
      value = numberToBytes(value);
    } else {
      value = stringToBytes(value);
    }
    return ['bytes32', keccak256(value)];
  }

  if (type.endsWith(']')) {
    if (version === SignTypedDataVersion.V3) {
      throw new Error(
        'Arrays are unimplemented in encodeData; use V4 extension',
      );
    }
    const parsedType = type.slice(0, type.lastIndexOf('['));
    const typeValuePairs: ReturnType<typeof encodeField>[] = value.map(
      (item: any) => encodeField(types, name, parsedType, item, version),
    );
    return [
      'bytes32',
      keccak256(
        encode(
          typeValuePairs.map(([fieldType]) => fieldType),
          typeValuePairs.map(([, fieldValue]) => fieldValue),
        ),
      ),
    ];
  }

  return [type, value];
}

/**
 * Encodes an object by encoding and concatenating each of its members.
 *
 * @param primaryType - The root type.
 * @param data - The object to encode.
 * @param types - Type definitions for all types included in the message.
 * @param version - The EIP-712 version the encoding should comply with.
 * @returns An encoded representation of an object.
 */
function encodeData(
  primaryType: string,
  data: Record<string, unknown>,
  types: Record<string, MessageTypeProperty[]>,
  version: SignTypedDataVersion.V3 | SignTypedDataVersion.V4,
): Uint8Array {
  validateVersion(version, [SignTypedDataVersion.V3, SignTypedDataVersion.V4]);

  const encodedTypes = ['bytes32'];
  const encodedValues: (string | bigint | boolean | Uint8Array)[] = [
    hashType(primaryType, types),
  ];

  for (const field of types[primaryType]) {
    if (version === SignTypedDataVersion.V3 && data[field.name] === undefined) {
      continue;
    }
    const [type, value] = encodeField(
      types,
      field.name,
      field.type,
      data[field.name],
      version,
    );
    encodedTypes.push(type);
    encodedValues.push(value);
  }

  return encode(encodedTypes, encodedValues);
}

/**
 * Encodes the type of an object by encoding a comma delimited list of its members.
 *
 * @param primaryType - The root type to encode.
 * @param types - Type definitions for all types included in the message.
 * @returns An encoded representation of the primary type.
 */
function encodeType(
  primaryType: string,
  types: Record<string, MessageTypeProperty[]>,
): string {
  let result = '';
  const unsortedDeps = findTypeDependencies(primaryType, types);
  unsortedDeps.delete(primaryType);

  const deps = [primaryType, ...Array.from(unsortedDeps).sort()];
  for (const type of deps) {
    const children = types[type];
    if (!children) {
      throw new Error(`No type definition specified: ${type}`);
    }

    result += `${type}(${types[type]
      .map(({ name, type: propertyType }) => `${propertyType} ${name}`)
      .join(',')})`;
  }

  return result;
}

/**
 * Finds all types within a type definition object.
 *
 * @param primaryType - The root type.
 * @param types - Type definitions for all types included in the message.
 * @param results - The current set of accumulated types.
 * @returns The set of all types found in the type definition.
 */
function findTypeDependencies(
  primaryType: string,
  types: Record<string, MessageTypeProperty[]>,
  results: Set<string> = new Set(),
): Set<string> {
  if (typeof primaryType !== 'string') {
    throw new Error(
      `Invalid findTypeDependencies input ${JSON.stringify(primaryType)}`,
    );
  }
  const match = primaryType.match(/^\w*/u) as RegExpMatchArray;
  [primaryType] = match;
  if (results.has(primaryType) || types[primaryType] === undefined) {
    return results;
  }

  results.add(primaryType);

  for (const field of types[primaryType]) {
    findTypeDependencies(field.type, types, results);
  }
  return results;
}

/**
 * Hashes an object.
 *
 * @param primaryType - The root type.
 * @param data - The object to hash.
 * @param types - Type definitions for all types included in the message.
 * @param version - The EIP-712 version the encoding should comply with.
 * @returns The hash of the object.
 */
function hashStruct(
  primaryType: string,
  data: Record<string, unknown>,
  types: Record<string, MessageTypeProperty[]>,
  version: SignTypedDataVersion.V3 | SignTypedDataVersion.V4,
): Uint8Array {
  validateVersion(version, [SignTypedDataVersion.V3, SignTypedDataVersion.V4]);

  const encoded = encodeData(primaryType, data, types, version);
  return keccak256(encoded);
}

/**
 * Hashes the type of an object.
 *
 * @param primaryType - The root type to hash.
 * @param types - Type definitions for all types included in the message.
 * @returns The hash of the object type.
 */
function hashType(
  primaryType: string,
  types: Record<string, MessageTypeProperty[]>,
): Uint8Array {
  const encodedHashType = stringToBytes(encodeType(primaryType, types));
  return keccak256(encodedHashType);
}

/**
 * Removes properties from a message object that are not defined per EIP-712.
 *
 * @param data - The typed message object.
 * @returns The typed message object with only allowed fields.
 */
function sanitizeData<T extends MessageTypes>(
  data: TypedMessage<T>,
): TypedMessage<T> {
  const sanitizedData: Partial<TypedMessage<T>> = {};
  for (const key in TYPED_MESSAGE_SCHEMA.properties) {
    const typedKey = key as keyof TypedMessage<T>;
    if (data[typedKey]) {
      Object.assign(sanitizedData, { [typedKey]: data[typedKey] });
    }
  }

  if ('types' in sanitizedData) {
    // TODO: Fix types
    sanitizedData.types = { EIP712Domain: [], ...sanitizedData.types } as any;
  }
  return sanitizedData as Required<TypedMessage<T>>;
}

/**
 * Create a EIP-712 Domain Hash.
 * This hash is used at the top of the EIP-712 encoding.
 *
 * @param typedData - The typed message to hash.
 * @param version - The EIP-712 version the encoding should comply with.
 * @returns The hash of the domain object.
 */
function eip712DomainHash<T extends MessageTypes>(
  typedData: TypedMessage<T>,
  version: SignTypedDataVersion.V3 | SignTypedDataVersion.V4,
): Uint8Array {
  validateVersion(version, [SignTypedDataVersion.V3, SignTypedDataVersion.V4]);

  const sanitizedData = sanitizeData(typedData);
  const { domain } = sanitizedData;
  const domainType = { EIP712Domain: sanitizedData.types.EIP712Domain };
  return hashStruct('EIP712Domain', domain, domainType, version);
}

/**
 * Hash a typed message according to EIP-712. The returned message starts with the EIP-712 prefix,
 * which is "1901", followed by the hash of the domain separator, then the data (if any).
 * The result is hashed again and returned.
 *
 * This function does not sign the message. The resulting hash must still be signed to create an
 * EIP-712 signature.
 *
 * @param typedData - The typed message to hash.
 * @param version - The EIP-712 version the encoding should comply with.
 * @returns The hash of the typed message.
 */
function eip712Hash<T extends MessageTypes>(
  typedData: TypedMessage<T>,
  version: SignTypedDataVersion.V3 | SignTypedDataVersion.V4,
): Uint8Array {
  validateVersion(version, [SignTypedDataVersion.V3, SignTypedDataVersion.V4]);

  const sanitizedData = sanitizeData(typedData);
  const parts: Uint8Array[] = [hexToBytes('1901')];
  parts.push(eip712DomainHash(typedData, version));

  if (sanitizedData.primaryType !== 'EIP712Domain') {
    parts.push(
      hashStruct(
        // TODO: Validate that this is a string, so this type cast can be removed.
        sanitizedData.primaryType as string,
        sanitizedData.message,
        sanitizedData.types,
        version,
      ),
    );
  }
  return keccak256(concatBytes(parts));
}

/**
 * Normalize a field value, as described in {@link normalizeTypedData}.
 *
 * @param types - Type definitions for all types included in the message.
 * @param type - The type of the field.
 * @param value - The value of the field.
 * @param version - The EIP-712 version the encoding should comply with.
 * @returns The normalized value, or the same value if nothing changed.
 */
function normalizeField(
  types: Record<string, MessageTypeProperty[]>,
  type: string,
  value: unknown,
  version: SignTypedDataVersion.V3 | SignTypedDataVersion.V4,
): unknown {
  if (types[type] !== undefined) {
    return normalizeStruct(types, type, value, version);
  }

  if (type.endsWith(']')) {
    if (version === SignTypedDataVersion.V3 || !Array.isArray(value)) {
      return value;
    }

    const itemType = type.slice(0, type.lastIndexOf('['));
    const items = value.map((item: unknown) =>
      normalizeField(types, itemType, item, version),
    );

    return items.some((item, index) => item !== value[index]) ? items : value;
  }

  return coerceAtomicValue(type, value);
}

/**
 * Normalize the fields of a struct, as described in {@link normalizeTypedData}.
 *
 * @param types - Type definitions for all types included in the message.
 * @param type - The struct type.
 * @param data - The struct value.
 * @param version - The EIP-712 version the encoding should comply with.
 * @returns The normalized struct, or the same value if nothing changed.
 */
function normalizeStruct(
  types: Record<string, MessageTypeProperty[]>,
  type: string,
  data: unknown,
  version: SignTypedDataVersion.V3 | SignTypedDataVersion.V4,
): unknown {
  const fields = types[type];

  if (!isPlainObject(data) || !Array.isArray(fields)) {
    return data;
  }

  const declarationCounts = new Map<unknown, number>();
  for (const field of fields) {
    const name: unknown = isPlainObject(field) ? field.name : undefined;
    declarationCounts.set(name, (declarationCounts.get(name) ?? 0) + 1);
  }

  let normalizedData: Record<PropertyKey, unknown> | undefined;

  for (const field of fields) {
    if (!isPlainObject(field) || typeof field.type !== 'string') {
      continue;
    }

    const { name, type: fieldType } = field;

    // A value that is declared more than once is encoded once for each
    // declaration, possibly with different types, so it is not changed.
    if (declarationCounts.get(name) !== 1) {
      continue;
    }

    const value = hasProperty(data, name) ? data[name] : undefined;

    if (value === undefined) {
      continue;
    }

    const normalizedValue = normalizeField(types, fieldType, value, version);

    if (normalizedValue !== value) {
      normalizedData ??= { ...data };
      normalizedData[name] = normalizedValue;
    }
  }

  return normalizedData ?? data;
}

/**
 * Normalize the values of a typed message to the values that are encoded for
 * them by {@link eip712Hash}, {@link signTypedData} and
 * {@link recoverTypedSignature}.
 *
 * The encoder accepts several formats for some types, and converts them to the
 * value that is signed. For example, an `address` can be a number, a hex string
 * with fewer than 40 digits, or another string that is parsed as described in
 * {@link reallyStrangeAddressToBytes}. Normalizing a typed message before it is
 * displayed or validated ensures that the displayed and validated values are
 * the values that are signed.
 *
 * Only values that are not in a canonical format are changed:
 *
 * - `address`: values other than `0x`-prefixed, 40-digit hex strings are
 * converted to the `0x`-prefixed, 20-byte hex string that is signed. A `0X`
 * prefix is replaced with `0x`, and the case of the digits is kept. Other
 * values are converted to lowercase.
 * - `intN` and `uintN`: values other than safe integer numbers, decimal strings
 * without leading zeros, and `0x`-prefixed hex strings of at most 32 bytes are
 * converted to a decimal string.
 * - `bytesN` and `bytes`: numbers, odd-length hex strings, and hex strings with
 * a `0X` prefix are converted to an even-length, lowercase, `0x`-prefixed hex
 * string.
 * - `string`: `null` is converted to an empty string.
 *
 * Values that cannot be encoded are not changed, so the encoder still throws
 * for them. Numbers in `string` fields are not changed either: they are encoded
 * as bytes rather than as text, and there is no string with the same encoding.
 * Fields and keys that are not declared in `types` are not changed, and
 * neither are fields whose name is declared more than once in the same type.
 *
 * The typed message is not modified. If no value is changed, the same object is
 * returned.
 *
 * @param typedData - The typed message to normalize.
 * @param version - The EIP-712 version the encoding should comply with.
 * @returns The normalized typed message.
 */
function normalizeTypedData<Types extends MessageTypes>(
  typedData: TypedMessage<Types>,
  version: SignTypedDataVersion.V3 | SignTypedDataVersion.V4,
): TypedMessage<Types> {
  validateVersion(version, [SignTypedDataVersion.V3, SignTypedDataVersion.V4]);

  const { types, primaryType, domain, message } = typedData;

  if (!isPlainObject(types)) {
    return typedData;
  }

  const normalizedDomain = normalizeStruct(
    { EIP712Domain: types.EIP712Domain },
    'EIP712Domain',
    domain,
    version,
  );

  const normalizedMessage =
    typeof primaryType === 'string' && primaryType !== 'EIP712Domain'
      ? normalizeStruct(types, primaryType, message, version)
      : message;

  if (normalizedDomain === domain && normalizedMessage === message) {
    return typedData;
  }

  return {
    ...typedData,
    domain: normalizedDomain as TypedMessage<Types>['domain'],
    message: normalizedMessage as TypedMessage<Types>['message'],
  };
}

/**
 * A collection of utility functions used for signing typed data.
 */
export const TypedDataUtils = {
  encodeData,
  encodeType,
  findTypeDependencies,
  hashStruct,
  hashType,
  sanitizeData,
  eip712Hash,
  eip712DomainHash,
  normalizeTypedData,
};

/**
 * Generate the "V1" hash for the provided typed message.
 *
 * The hash will be generated in accordance with an earlier version of the EIP-712
 * specification. This hash is used in `signTypedData_v1`.
 *
 * @param typedData - The typed message.
 * @returns The '0x'-prefixed hex encoded hash representing the type of the provided message.
 */
export function typedSignatureHash(typedData: TypedDataV1Field[]): string {
  const hash = _typedSignatureHash(typedData);
  return bytesToHex(hash);
}

/**
 * Normalize a value, so that `@metamask/abi-utils` can handle it. This
 * matches the behaviour of the `ethereumjs-abi` library.
 *
 * @param type - The type of the value to normalize.
 * @param value - The value to normalize.
 * @returns The normalized value.
 */
function normalizeValue(type: string, value: unknown): any {
  if (isArrayType(type) && Array.isArray(value)) {
    const [innerType] = getArrayType(type);
    return value.map((item) => normalizeValue(innerType, item));
  }

  if (type === 'address') {
    if (isStrictHexString(value)) {
      return padStart(hexToBytes(value).subarray(0, 20), 20);
    }

    if (value instanceof Uint8Array) {
      return padStart(value.subarray(0, 20), 20);
    }
  }

  if (type === 'bool') {
    return normalizeBool(value);
  }

  if (type.startsWith('bytes') && type !== 'bytes') {
    const length = getByteLength(type);
    if (typeof value === 'number') {
      if (value < 0) {
        // `solidityPack(['bytesN'], [-1])` returns `0x00..00`.
        return new Uint8Array();
      }

      return numberToBytes(value).subarray(0, length);
    }

    if (isStrictHexString(value)) {
      return hexToBytes(value).subarray(0, length);
    }

    if (value instanceof Uint8Array) {
      return value.subarray(0, length);
    }
  }

  if (type.startsWith('uint')) {
    if (typeof value === 'number') {
      return Math.abs(value);
    }
  }

  if (type.startsWith('int')) {
    if (typeof value === 'number') {
      const length = getLength(type);
      return BigInt.asIntN(length, BigInt(value));
    }
  }

  return value;
}

/**
 * For some reason `ethereumjs-abi` treats `address` and `address[]` differently
 * so we need to normalize `address[]` differently.
 *
 * @param values - The values to normalize.
 * @returns The normalized values.
 */
function normalizeAddresses(values: unknown[]) {
  return values.map((value) => {
    if (typeof value === 'number') {
      return padStart(numberToBytes(value), 32);
    }

    if (isStrictHexString(value)) {
      return padStart(hexToBytes(value).subarray(0, 32), 32);
    }

    if (value instanceof Uint8Array) {
      return padStart(value.subarray(0, 32), 32);
    }

    return value;
  });
}

/**
 * For some reason `ethereumjs-abi` treats `intN` and `intN[]` differently
 * so we need to normalize `intN[]` differently.
 *
 * @param type - The type of the value to normalize.
 * @param values - The values to normalize.
 * @returns The normalized values.
 */
function normalizeIntegers(type: string, values: unknown[]) {
  return values.map((value) => {
    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'bigint'
    ) {
      const bigIntValue = parseNumber(type, value);
      if (bigIntValue >= BigInt(0)) {
        return padStart(bigIntToBytes(bigIntValue), 32);
      }

      const length = getLength(type);
      const asIntN = BigInt.asIntN(length, bigIntValue);
      return signedBigIntToBytes(asIntN, 32);
    }

    return value;
  });
}

/**
 * Generate the "V1" hash for the provided typed message.
 *
 * The hash will be generated in accordance with an earlier version of the EIP-712
 * specification. This hash is used in `signTypedData_v1`.
 *
 * @param typedData - The typed message.
 * @returns The hash representing the type of the provided message.
 */
function _typedSignatureHash(typedData: TypedDataV1): Uint8Array {
  const error = new Error('Expect argument to be non-empty array');
  if (
    typeof typedData !== 'object' ||
    !('length' in typedData) ||
    !typedData.length
  ) {
    throw error;
  }

  const normalizedData = typedData.map(({ name, type, value }) => {
    // Handle an edge case with `address[]` types.
    if (type === 'address[]') {
      return {
        name,
        type: 'bytes32[]',
        value: normalizeAddresses(value),
      };
    }

    // Handle an edge case with `intN[]` types.
    if (type.startsWith('int') && isArrayType(type)) {
      const [innerType, length] = getArrayType(type);
      return {
        name,
        type: `bytes32[${length ?? ''}]`,
        value: normalizeIntegers(innerType, value),
      };
    }

    return {
      name,
      type,
      value: normalizeValue(type, value),
    };
  });

  const data = normalizedData.map((e) => {
    if (e.type !== 'bytes') {
      return e.value;
    }

    return legacyToBytes(e.value);
  });
  const types = normalizedData.map((e) => {
    if (e.type === 'function') {
      throw new Error('Unsupported or invalid type: "function"');
    }

    return e.type;
  });
  const schema = typedData.map((e) => {
    if (!e.name) {
      throw error;
    }
    return `${e.type} ${e.name}`;
  });

  return keccak256(
    encodePacked(
      ['bytes32', 'bytes32'],
      [
        keccak256(encodePacked(['string[]'], [schema], true)),
        keccak256(encodePacked(types, data, true)),
      ],
    ),
  );
}

/**
 * Sign typed data according to EIP-712. The signing differs based upon the `version`.
 *
 * V1 is based upon [an early version of
 * EIP-712](https://github.com/ethereum/EIPs/pull/712/commits/21abe254fe0452d8583d5b132b1d7be87c0439ca)
 * that lacked some later security improvements, and should generally be neglected in favor of
 * later versions.
 *
 * V3 is based on [EIP-712](https://eips.ethereum.org/EIPS/eip-712), except that arrays and
 * recursive data structures are not supported.
 *
 * V4 is based on [EIP-712](https://eips.ethereum.org/EIPS/eip-712), and includes full support of
 * arrays and recursive data structures.
 *
 * @param options - The signing options.
 * @param options.privateKey - The private key to sign with.
 * @param options.data - The typed data to sign.
 * @param options.version - The signing version to use.
 * @returns The '0x'-prefixed hex encoded signature.
 */
export function signTypedData<
  V extends SignTypedDataVersion,
  T extends MessageTypes,
>({
  privateKey,
  data,
  version,
}: {
  privateKey: Uint8Array;
  data: V extends 'V1' ? TypedDataV1 : TypedMessage<T>;
  version: V;
}): string {
  validateVersion(version);
  if (isNullish(data)) {
    throw new Error('Missing data parameter');
  } else if (isNullish(privateKey)) {
    throw new Error('Missing private key parameter');
  }

  const messageHash =
    version === SignTypedDataVersion.V1
      ? _typedSignatureHash(data as TypedDataV1)
      : TypedDataUtils.eip712Hash(data as TypedMessage<T>, version);
  const signature = ecsign(messageHash, privateKey);
  return concatSig(bigIntToBytes(signature.v), signature.r, signature.s);
}

/**
 * Recover the address of the account that created the given EIP-712
 * signature. The version provided must match the version used to
 * create the signature.
 *
 * @param options - The signature recovery options.
 * @param options.data - The typed data that was signed.
 * @param options.signature - The '0x-prefixed hex encoded message signature.
 * @param options.version - The signing version to use.
 * @returns The '0x'-prefixed hex address of the signer.
 */
export function recoverTypedSignature<
  V extends SignTypedDataVersion,
  T extends MessageTypes,
>({
  data,
  signature,
  version,
}: {
  data: V extends 'V1' ? TypedDataV1 : TypedMessage<T>;
  signature: string;
  version: V;
}): string {
  validateVersion(version);
  if (isNullish(data)) {
    throw new Error('Missing data parameter');
  } else if (isNullish(signature)) {
    throw new Error('Missing signature parameter');
  }

  const messageHash =
    version === SignTypedDataVersion.V1
      ? _typedSignatureHash(data as TypedDataV1)
      : TypedDataUtils.eip712Hash(data as TypedMessage<T>, version);
  const publicKey = recoverPublicKey(messageHash, signature);
  const sender = publicToAddress(publicKey);
  return bytesToHex(sender);
}
