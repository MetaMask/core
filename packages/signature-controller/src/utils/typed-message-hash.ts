import { SignTypedDataVersion, TypedDataUtils } from '@metamask/eth-sig-util';
import type { TypedMessage, MessageTypes } from '@metamask/eth-sig-util';
import { add0x, bytesToHex, remove0x } from '@metamask/utils';
import type { Hex } from '@metamask/utils';

import type { SignatureControllerMessenger } from '../SignatureController.js';
import type {
  MessageParamsTyped,
  TypedMessageSigningRequestHook,
} from '../types.js';

/**
 * Sign EIP-712 typed data by signing a hash, if the signing request hook
 * returns how, such as for an account whose post-quantum key signs a hash
 * derived from the EIP-712 hash.
 *
 * Experimental.
 *
 * @param request - Request.
 * @param request.getSigningRequest - Get how the typed message is signed.
 * @param request.messageParams - Typed data request.
 * @param request.messenger - Controller messenger.
 * @param request.networkClientId - ID of the network client of the chain.
 * @param request.version - Typed data version.
 * @returns Signature, or undefined to sign the typed data with the keyring.
 */
export async function signTypedMessageHash({
  getSigningRequest,
  messageParams,
  messenger,
  networkClientId,
  version,
}: {
  getSigningRequest?: TypedMessageSigningRequestHook;
  messageParams: MessageParamsTyped;
  messenger: SignatureControllerMessenger;
  networkClientId: string;
  version?: string;
}): Promise<Hex | undefined> {
  if (!getSigningRequest || version !== SignTypedDataVersion.V4) {
    return undefined;
  }

  let hash: Hex;

  try {
    const typedData = (
      typeof messageParams.data === 'string'
        ? JSON.parse(messageParams.data)
        : messageParams.data
    ) as TypedMessage<MessageTypes>;

    hash = bytesToHex(
      TypedDataUtils.eip712Hash(typedData, SignTypedDataVersion.V4),
    );
  } catch {
    // Left to the keyring, which rejects invalid typed data.
    return undefined;
  }

  const from = messageParams.from as Hex;

  const signingRequest = await getSigningRequest({
    from,
    hash,
    networkClientId,
  });

  if (!signingRequest) {
    return undefined;
  }

  const signature = await messenger.call('KeyringController:signHash', {
    from,
    hash: signingRequest.hash,
    keyringType: signingRequest.keyringType,
  });

  return add0x(remove0x(signingRequest.signaturePrefix) + remove0x(signature));
}
