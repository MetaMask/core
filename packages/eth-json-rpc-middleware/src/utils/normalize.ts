import type { Hex } from '@metamask/byte-utils';
import { TypedDataUtils } from '@metamask/eth-sig-util';
import type {
  MessageTypes,
  SignTypedDataVersion,
  TypedMessage,
} from '@metamask/eth-sig-util';
import { rpcErrors } from '@metamask/rpc-errors';
import type { Json } from '@metamask/type-utils';
import { isValidHexAddress } from '@metamask/utils';

type EIP712Domain = {
  verifyingContract: Hex;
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
 * The `0X` prefix of `domain.verifyingContract` is replaced with `0x`, and
 * `domain.verifyingContract` is validated, before the other values are
 * normalized. This ensures that a `verifyingContract` that is rejected without
 * normalization is still rejected.
 *
 * The values of the typed data are then replaced with the values that are
 * signed for them, as returned by `TypedDataUtils.normalizeTypedData`, so that
 * the values that are displayed and validated are the values that are signed.
 *
 * @param messageData - The messageData to normalize.
 * @param version - The version of the typed data.
 * @returns The normalized messageData as a JSON string, or the original
 * messageData if it is not changed or cannot be parsed.
 * @throws An invalid input error if `domain.verifyingContract` is invalid.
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
  let dataWithHexPrefix = data;

  if (
    typeof verifyingContract === 'string' &&
    verifyingContract.startsWith('0X')
  ) {
    dataWithHexPrefix = {
      ...data,
      domain: {
        ...data.domain,
        verifyingContract: normalizeContractAddress(verifyingContract),
      },
    };
  }

  validateVerifyingContract(dataWithHexPrefix);

  const normalizedData: unknown = TypedDataUtils.normalizeTypedData(
    dataWithHexPrefix as unknown as TypedMessage<MessageTypes>,
    version,
  );

  return normalizedData === data ? messageData : JSON.stringify(normalizedData);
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
 * Validates the verifyingContract of typed data.
 *
 * This function allows the verifyingContract to be either:
 * - A valid hex address
 * - The string "cosmos" (as it is hard-coded in some Cosmos ecosystem's EVM adapters)
 * - An empty string
 *
 * @param data - The typed data.
 * @throws An invalid input error if the verifyingContract is invalid.
 */
function validateVerifyingContract(data: SignTypedMessageDataV3V4): void {
  const { verifyingContract } = data.domain ?? {};
  // Explicit check for cosmos here has been added to address this issue
  // https://github.com/MetaMask/eth-json-rpc-middleware/issues/337
  if (
    verifyingContract &&
    (verifyingContract as string) !== 'cosmos' &&
    !isValidHexAddress(verifyingContract)
  ) {
    throw rpcErrors.invalidInput();
  }
}

/**
 * Replaces the `0X` prefix of an address with `0x`.
 *
 * @param address - The address with a `0X` prefix.
 * @returns The address with a `0x` prefix.
 */
function normalizeContractAddress(address: Hex): Hex {
  return `0x${address.slice(2)}`;
}
