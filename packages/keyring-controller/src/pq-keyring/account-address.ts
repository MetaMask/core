import { bytesToHex, concatBytes, hexToBytes } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { keccak_256 as keccak256 } from '@noble/hashes/sha3';

/**
 * Get the address of a Monad native post-quantum account, which commits to
 * its FLEX_AUTH scheme and public key: `keccak256(scheme_id || pk)[12:]`.
 *
 * @param request - Request.
 * @param request.publicKey - Public key.
 * @param request.schemeId - FLEX_AUTH scheme ID, e.g. 1 for ML-DSA-65.
 * @returns Account address.
 */
export function getMonadAccountAddress({
  publicKey,
  schemeId,
}: {
  publicKey: Hex;
  schemeId: number;
}): Hex {
  return bytesToHex(
    keccak256(
      concatBytes([new Uint8Array([schemeId]), hexToBytes(publicKey)]),
    ).slice(12),
  );
}
