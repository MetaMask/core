import { SignTypedDataVersion, TypedDataUtils } from '@metamask/eth-sig-util';
import type { TypedMessage, MessageTypes } from '@metamask/eth-sig-util';
import { bytesToHex } from '@metamask/utils';
import type { Hex } from '@metamask/utils';

import type { SignatureControllerMessenger } from '../SignatureController.js';
import type { MessageParamsTyped } from '../types.js';

/**
 * Sign EIP-712 typed data with the post-quantum key of the account, if the
 * transaction controller signs for it with one, such as an EOA that disabled
 * its ECDSA authority and whose signer is the key.
 *
 * Experimental.
 *
 * @param request - Request.
 * @param request.messageParams - Typed data request.
 * @param request.messenger - Controller messenger.
 * @param request.networkClientId - ID of the network client of the chain.
 * @param request.version - Typed data version.
 * @returns Signature, or undefined to sign with the keyring.
 */
export async function signPQTypedMessage({
  messageParams,
  messenger,
  networkClientId,
  version,
}: {
  messageParams: MessageParamsTyped;
  messenger: SignatureControllerMessenger;
  networkClientId: string;
  version?: string;
}): Promise<Hex | undefined> {
  if (version !== SignTypedDataVersion.V4) {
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

  return await messenger.call('TransactionController:signPQTypedMessage', {
    from: messageParams.from as Hex,
    hash,
    networkClientId,
  });
}
