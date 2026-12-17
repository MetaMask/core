import { add0x, remove0x } from '@metamask/utils';
import type { Hex } from '@metamask/utils';

import { getPQSignerSignature } from './signers.js';

/**
 * Get the EIP-8430 sender authorization of an EOA delegated to the PQ Lean
 * DeleGator, signed by its post-quantum signer: the sender as the
 * authenticator, then lean-account's signer validation data,
 * `uint16(length) || signature` per signer, where the signature is the
 * signer's ERC-7913 signature. The node verifies it against the sender's
 * signers through their verifiers.
 *
 * @param request - Request.
 * @param request.from - The EOA.
 * @param request.keyringType - Type of the keyring holding the key.
 * @param request.publicKey - Public key.
 * @param request.signature - Signature of the transaction signing hash.
 * @returns Sender authorization.
 */
export function getPQSenderAuth({
  from,
  keyringType,
  publicKey,
  signature,
}: {
  from: Hex;
  keyringType: string;
  publicKey: Hex;
  signature: Hex;
}): Hex {
  const proof = remove0x(
    getPQSignerSignature({ keyringType, publicKey, signature }) as Hex,
  );

  return add0x(
    remove0x(from).toLowerCase() +
      (proof.length / 2).toString(16).padStart(4, '0') +
      proof,
  );
}

/**
 * Get the length of the sender authorization from {@link getPQSenderAuth}.
 *
 * @param keyringType - Type of the keyring holding the key.
 * @param publicKey - Public key.
 * @returns Length in bytes.
 */
export function getPQSenderAuthLength(
  keyringType: string,
  publicKey: Hex,
): number {
  const signature = getPQSignerSignature({ keyringType, publicKey });
  return (
    20 +
    2 +
    (typeof signature === 'number'
      ? signature
      : remove0x(signature).length / 2)
  );
}
