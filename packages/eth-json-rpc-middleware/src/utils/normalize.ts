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
 * Normalizes the messageData for the eth_signTypedData
 *
 * Callers must validate the typed data with `validateVerifyingContract` first.
 * This ensures that a `verifyingContract` that is rejected without
 * normalization is still rejected.
 *
 * The `0X` prefix of `domain.verifyingContract` is replaced with `0x`. The
 * other values of the typed data are then replaced with the values that are
 * signed for them, as returned by `TypedDataUtils.normalizeTypedData`, so that
 * the values that are displayed and validated are the values that are signed.
 * `domain.chainId` is the exception: it is kept as it was sent, because the
 * chain ID checks of the clients and of `SignatureController` parse it
 * themselves, and normalizing it would change which chain IDs they accept.
 * Its encoding is the same in both formats, so the signature does not change.
 *
 * Typed data that is an object is always returned as a JSON string, as
 * `normalizeTypedMessageParams` of `SignatureController` does, so that the
 * typed data has the same representation whether or not a value is normalized.
 *
 * `JSON.parse` returns `Infinity` for numbers that are too large, such as
 * `1e400`, and `JSON.stringify` serializes them as `null`, which can change
 * whether the typed data can be signed. Typed data that was serialized before
 * normalization was added, because it is an object or has a
 * `domain.verifyingContract`, is still serialized with `JSON.stringify`. Other
 * typed data with a number that is not finite is serialized with
 * {@link stringifyKeepingNonFiniteNumbers}, so that the number is parsed as the
 * same value after normalization.
 *
 * @param messageData - The messageData to normalize.
 * @param version - The version of the typed data.
 * @returns The normalized messageData as a JSON string, or the original
 * messageData if it is a string that is not changed or cannot be parsed.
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

  const verifyingContract = data.domain?.verifyingContract;
  let dataWithLowercaseHexPrefix = data;

  if (typeof verifyingContract === 'string') {
    const lowercasePrefixContract = normalizeContractAddress(verifyingContract);

    if (lowercasePrefixContract !== verifyingContract) {
      dataWithLowercaseHexPrefix = {
        ...data,
        domain: {
          ...data.domain,
          verifyingContract: lowercasePrefixContract,
        },
      };
    }
  }

  const normalizedData: unknown = keepChainId(
    data,
    TypedDataUtils.normalizeTypedData(
      dataWithLowercaseHexPrefix as unknown as TypedMessage<MessageTypes>,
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

  if (verifyingContract) {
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
 * Restores the `domain.chainId` of the original typed data in the normalized
 * typed data, as described in {@link normalizeTypedMessage}.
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
