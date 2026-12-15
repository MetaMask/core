import { SignTypedDataVersion, TypedDataUtils } from '@metamask/eth-sig-util';
import type { TypedMessage, MessageTypes } from '@metamask/eth-sig-util';
import {
  PQTransactionType,
  getEnvelopeDigestData,
  getPQ7702KeystoreAddress,
  getPQClaimKey,
  getPQProof,
  getPQTransactionType,
  isPQKeyringType,
} from '@metamask/transaction-controller';
import { add0x, bytesToHex, remove0x } from '@metamask/utils';
import type { Hex } from '@metamask/utils';

import type { SignatureControllerMessenger } from '../SignatureController.js';
import type { MessageParamsTyped } from '../types.js';

/**
 * Sign EIP-712 typed data with the post-quantum key of an EOA that disabled
 * its ECDSA authority and whose EIP-8130 Keystore actor is the key, on frame
 * chains.
 *
 * Experimental. The key signs the Keystore's account- and chain-bound
 * envelope digest of the typed data hash. The ERC-1271 signature is the
 * Keystore envelope `0x01 || authenticator || claimKey`, which the claim
 * authenticator only accepts in a frame transaction with a PROOF frame of
 * the key over the digest. So the signature returned is the envelope followed
 * by the proof, `publicKey || signature`. The redeemer puts it in the
 * delegation as is, and the wallet sending the redemption crops it to the
 * envelope and moves the proof to a PROOF frame.
 *
 * @param request - Request.
 * @param request.chainId - Chain ID.
 * @param request.messageParams - Typed data request.
 * @param request.messenger - Controller messenger.
 * @param request.networkClientId - ID of the network client of the chain.
 * @param request.version - Typed data version.
 * @returns Envelope followed by the proof, or undefined if the account does
 * not sign with a post-quantum key.
 */
export async function signPQTypedMessage({
  chainId,
  messageParams,
  messenger,
  networkClientId,
  version,
}: {
  chainId: Hex;
  messageParams: MessageParamsTyped;
  messenger: SignatureControllerMessenger;
  networkClientId: string;
  version?: string;
}): Promise<Hex | undefined> {
  const keystore = getPQ7702KeystoreAddress(chainId);

  if (
    version !== SignTypedDataVersion.V4 ||
    !keystore ||
    getPQTransactionType(chainId) !== PQTransactionType.EIP8141
  ) {
    return undefined;
  }

  const from = messageParams.from as Hex;

  const { authenticator, isECDSADisabled, isEOA, keyringType, publicKey } =
    await messenger.call('TransactionController:getSigner', {
      from,
      networkClientId,
    });

  if (
    !isEOA ||
    !isECDSADisabled ||
    !authenticator ||
    !publicKey ||
    !keyringType ||
    !isPQKeyringType(keyringType)
  ) {
    return undefined;
  }

  const typedData = (
    typeof messageParams.data === 'string'
      ? JSON.parse(messageParams.data)
      : messageParams.data
  ) as TypedMessage<MessageTypes>;

  const hash = bytesToHex(
    TypedDataUtils.eip712Hash(typedData, SignTypedDataVersion.V4),
  );

  const { provider } = messenger.call(
    'NetworkController:getNetworkClientById',
    networkClientId,
  );

  const digest = (await provider.request({
    method: 'eth_call',
    params: [
      {
        data: getEnvelopeDigestData(from, hash),
        to: keystore,
      },
      'latest',
    ],
  })) as Hex;

  const signature = await messenger.call(
    'KeyringController:signTransactionHash',
    { from, hash: digest, keyringType },
  );

  const { proof } = getPQProof({ keyringType, publicKey, signature });

  return add0x(
    `01${remove0x(authenticator).toLowerCase()}${remove0x(
      getPQClaimKey(keyringType, publicKey),
    )}${remove0x(proof as Hex)}`,
  );
}
