/**
 * Normalization of V3 and V4 typed messages to the values that are encoded for
 * them. `TypedDataUtils.normalizeTypedData` in `sign-typed-data.ts` validates
 * the version and calls {@link normalizeTypedMessageValues}, which walks the
 * typed message and coerces each value with `coerceAtomicValue`.
 *
 * Only types are imported from `sign-typed-data.ts`, so that this module and
 * `sign-typed-data.ts` do not import each other at runtime.
 */
import { hasProperty, isPlainObject } from '@metamask/type-utils';

import type {
  MessageTypeProperty,
  MessageTypes,
  SignTypedDataVersion,
  TypedMessage,
} from './sign-typed-data.js';
import { coerceAtomicValue } from './typed-data-coerce.js';

/**
 * A field type, parsed as an array type or not.
 */
type ParsedType =
  | { isArrayType: true; itemType: string }
  | { isArrayType: false };

/**
 * Parse a field type to check whether it is an array type, and if so, get the
 * type of its items.
 *
 * This uses the same rule as `encodeField` in `sign-typed-data.ts`, so that
 * the types that are normalized as arrays are the types that are encoded as
 * arrays. This rule differs from `isArrayType` in `@metamask/abi-utils`, which
 * does not accept types such as `uint256[x]`.
 *
 * @param type - The type of the field.
 * @returns The parsed type.
 */
function parseType(type: string): ParsedType {
  if (!type.endsWith(']')) {
    return { isArrayType: false };
  }

  return { isArrayType: true, itemType: type.slice(0, type.lastIndexOf('[')) };
}

/**
 * Normalize a field value, as described in
 * `TypedDataUtils.normalizeTypedData`.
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

  const parsedType = parseType(type);

  if (parsedType.isArrayType) {
    if (version === 'V3' || !Array.isArray(value)) {
      return value;
    }

    const items = value.map((item: unknown) =>
      normalizeField(types, parsedType.itemType, item, version),
    );

    return items.some((item, index) => item !== value[index]) ? items : value;
  }

  return coerceAtomicValue(type, value);
}

/**
 * Normalize the fields of a struct, as described in
 * `TypedDataUtils.normalizeTypedData`.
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

  // The names are counted as property keys, because names such as `1` and
  // `'1'` read and write the same property.
  const declarationCounts = new Map<string, number>();
  for (const field of fields) {
    const name = String(isPlainObject(field) ? field.name : undefined);
    declarationCounts.set(name, (declarationCounts.get(name) ?? 0) + 1);
  }

  let normalizedData: Record<PropertyKey, unknown> | undefined;

  for (const field of fields) {
    if (!isPlainObject(field) || typeof field.type !== 'string') {
      continue;
    }

    const { name, type: fieldType } = field;

    // A field whose name is declared more than once is encoded once for each
    // declaration, possibly with different types, so its value is not changed.
    if (declarationCounts.get(String(name)) !== 1) {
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
 * Normalize the `domain` and `message` of a typed message, as described in
 * `TypedDataUtils.normalizeTypedData`. The version must already be validated.
 *
 * @param typedData - The typed message to normalize.
 * @param version - The EIP-712 version the encoding should comply with.
 * @returns The normalized typed message, or the same object if no value is
 * changed.
 */
export function normalizeTypedMessageValues<Types extends MessageTypes>(
  typedData: TypedMessage<Types>,
  version: SignTypedDataVersion.V3 | SignTypedDataVersion.V4,
): TypedMessage<Types> {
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
