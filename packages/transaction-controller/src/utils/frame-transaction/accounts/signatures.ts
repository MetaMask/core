import { add0x, remove0x } from '@metamask/utils';
import type { Hex } from '@metamask/utils';

import { SignatureScheme } from '../constants.js';
import type { FrameSignature } from '../types.js';

/**
 * Get the signature list of accounts validating post-quantum signatures from
 * a single ARBITRARY entry holding `publicKey || signature`, for any
 * algorithm.
 *
 * @param request - Request.
 * @param request.publicKey - Public key of the account.
 * @param request.signature - Signature, or `0x` before signing.
 * @returns Signature list.
 */
export function getPQSignatures({
  publicKey,
  signature,
}: {
  publicKey: Hex;
  signature: Hex;
}): FrameSignature[] {
  return [
    {
      message: '0x',
      scheme: SignatureScheme.Arbitrary,
      signature:
        signature === '0x'
          ? '0x'
          : add0x(remove0x(publicKey) + remove0x(signature)),
      signer: '0x',
    },
  ];
}
