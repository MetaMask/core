import type { Hex } from '@metamask/byte-utils';
import { TypedDataUtils } from '@metamask/eth-sig-util';
import type {
  MessageTypes,
  SignTypedDataVersion,
  TypedMessage,
} from '@metamask/eth-sig-util';
import type { Json } from '@metamask/type-utils';

type EIP712Domain = {
  verifyingContract: Hex;
  chainId?: unknown;
};

type SignTypedMessageDataV3V4 = {
  types: Record<string, unknown>;
  domain: EIP712Domain;
  primaryType: string;
  message: unknown;
};

/**
 * Normalizes V3/V4 typed data, so that the values that are displayed and
 * validated are the values that are signed (see
 * `TypedDataUtils.normalizeTypedData`). `domain.chainId` and numbers that are
 * not finite are kept as they were received (see {@link keepChainId} and
 * {@link stringifyKeepingNonFiniteNumbers}).
 *
 * Callers must check the typed data with `validateVerifyingContract` first.
 *
 * @param messageData - The typed data, as a JSON string or an object.
 * @param version - The version of the typed data.
 * @returns The original string if nothing is normalized or it cannot be parsed,
 * and a JSON string otherwise. Objects are always returned as a JSON string.
 */
export function normalizeTypedMessage<MessageData extends Json>(
  messageData: MessageData,
  version: SignTypedDataVersion.V3 | SignTypedDataVersion.V4,
): MessageData | string {
  let data;
  try {
    data = parseTypedMessage(messageData as string);
  } catch {
    // Ignore normalization errors and pass the message as is
    return messageData;
  }

  const normalizedData: unknown = keepChainId(
    data,
    TypedDataUtils.normalizeTypedData(
      withLowercaseContractPrefix(
        data,
      ) as unknown as TypedMessage<MessageTypes>,
      version,
    ),
  );

  if (typeof messageData !== 'string') {
    return JSON.stringify(normalizedData);
  }

  if (!hasNonFiniteNumber(data)) {
    return normalizedData === data
      ? messageData
      : JSON.stringify(normalizedData);
  }

  if (data.domain?.verifyingContract) {
    return JSON.stringify(normalizedData);
  }

  return normalizedData === data
    ? messageData
    : stringifyKeepingNonFiniteNumbers(normalizedData);
}

/**
 * Parses the messageData to obtain the data object for EIP712 normalization
 *
 * @param data - The messageData to parse.
 * @returns The data object for EIP712 normalization.
 */
export function parseTypedMessage(data: string): SignTypedMessageDataV3V4 {
  if (typeof data !== 'string') {
    return data;
  }

  return JSON.parse(data);
}

/**
 * Replaces a `0X` prefix of `domain.verifyingContract` with `0x`, even if
 * `verifyingContract` is not declared in `EIP712Domain`.
 *
 * The typed data is not modified, because it can be the object that the caller
 * passed. If nothing is replaced, the same object is returned, so that
 * {@link normalizeTypedMessage} can pass typed data that is already normalized
 * through without serializing it again.
 *
 * @param data - The typed data.
 * @returns The typed data with a `0x`-prefixed `domain.verifyingContract`.
 */
function withLowercaseContractPrefix(
  data: SignTypedMessageDataV3V4,
): SignTypedMessageDataV3V4 {
  const verifyingContract = data.domain?.verifyingContract;

  if (typeof verifyingContract !== 'string') {
    return data;
  }

  const lowercasePrefixContract = normalizeContractAddress(verifyingContract);

  if (lowercasePrefixContract === verifyingContract) {
    return data;
  }

  return {
    ...data,
    domain: { ...data.domain, verifyingContract: lowercasePrefixContract },
  };
}

/**
 * Restores the `domain.chainId` of the original typed data in the normalized
 * typed data. The chain ID checks of the clients and of `SignatureController`
 * parse `domain.chainId` themselves, so normalizing it would change which chain
 * IDs they accept. Its encoding is the same in both formats, so the signature
 * does not change.
 *
 * @param data - The original typed data.
 * @param normalizedData - The normalized typed data.
 * @returns The normalized typed data with the original `domain.chainId`, or the
 * original typed data if no other value is normalized.
 */
function keepChainId(
  data: SignTypedMessageDataV3V4,
  normalizedData: TypedMessage<MessageTypes>,
): unknown {
  const { domain } = data;
  const normalizedDomain: Record<string, unknown> | undefined =
    normalizedData.domain;

  if (
    !normalizedDomain ||
    normalizedDomain === domain ||
    normalizedDomain.chainId === domain.chainId
  ) {
    return normalizedData;
  }

  const restoredDomain = { ...normalizedDomain, chainId: domain.chainId };
  const isDomainRestored = Object.entries(restoredDomain).every(
    ([key, value]) => value === (domain as Record<string, unknown>)[key],
  );

  if (isDomainRestored && normalizedData.message === data.message) {
    return data;
  }

  return { ...normalizedData, domain: restoredDomain };
}

/**
 * Checks whether a parsed JSON value contains a number that is not finite.
 * `JSON.parse` returns `Infinity` for numbers that are too large, such as
 * `1e400`, and `JSON.stringify` serializes them as `null`.
 *
 * @param value - The parsed JSON value.
 * @returns Whether the value contains a number that is not finite.
 */
function hasNonFiniteNumber(value: unknown): boolean {
  if (typeof value === 'number') {
    return !Number.isFinite(value);
  }

  if (typeof value === 'object' && value !== null) {
    return Object.values(value).some(hasNonFiniteNumber);
  }

  return false;
}

/**
 * Serializes a parsed JSON value like `JSON.stringify`, except that numbers
 * that are not finite are serialized as `1e999` or `-1e999` instead of `null`.
 * `JSON.parse` parses these numbers as `Infinity` and `-Infinity` again.
 *
 * `JSON.parse` returns `Infinity` for numbers that are too large, such as
 * `1e400`, and `JSON.stringify` serializes them as `null`, which can change
 * whether the typed data can be signed. Typed data that was already serialized
 * before normalization was added, because it is an object or has a
 * `domain.verifyingContract`, is still serialized with `JSON.stringify`. Other
 * typed data with a number that is not finite is serialized with this
 * function, so that the number is parsed as the same value after normalization.
 *
 * @param value - The parsed JSON value.
 * @returns The JSON string.
 */
function stringifyKeepingNonFiniteNumbers(value: unknown): string {
  if (typeof value === 'number' && !Number.isFinite(value)) {
    return value > 0 ? '1e999' : '-1e999';
  }

  if (Array.isArray(value)) {
    return `[${value.map(stringifyKeepingNonFiniteNumbers).join(',')}]`;
  }

  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value).map(
      ([key, entryValue]) =>
        `${JSON.stringify(key)}:${stringifyKeepingNonFiniteNumbers(entryValue)}`,
    );
    return `{${entries.join(',')}}`;
  }

  return JSON.stringify(value);
}

/**
 * Normalizes the address to standard hexadecimal format, by replacing a `0X`
 * prefix with `0x`.
 *
 * @param address - The address to normalize.
 * @returns The normalized address.
 */
export function normalizeContractAddress(address: Hex): Hex {
  if (address.startsWith('0X')) {
    return `0x${address.slice(2)}`;
  }
  return address;
}
