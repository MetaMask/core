import type { FrameSignatureData } from '@ethereumjs/tx-v10';
import { add0x, remove0x } from '@metamask/utils';
import type { Hex } from '@metamask/utils';

import { SignatureScheme } from './frame.js';

/**
 * On-chain IDs of the post-quantum signature algorithms of frame accounts,
 * keyed by the type of the keyring holding their keys. The ID identifies the
 * algorithm in the PQ account factory and the PQ EIP-7702 DeleGator.
 */
const PQ_ALGORITHM_IDS_BY_KEYRING_TYPE: Record<string, number> = {
  'ML-DSA-44 Keyring': 1,
  'leanSPHINCS Keyring': 2,
  'SLH-DSA-SHA2-128s Keyring': 3,
};

/**
 * Get the on-chain ID of the post-quantum signature algorithm of a keyring.
 *
 * @param keyringType - Keyring type, e.g. `ML-DSA-44 Keyring`.
 * @returns Algorithm ID.
 * @throws If the keyring type is unsupported.
 */
export function getPQAlgorithmId(keyringType: string): number {
  const id = PQ_ALGORITHM_IDS_BY_KEYRING_TYPE[keyringType];

  if (!id) {
    throw new Error(`Unsupported post-quantum keyring type: ${keyringType}`);
  }

  return id;
}

/**
 * Get the type of the keyring holding keys of a post-quantum signature
 * algorithm.
 *
 * @param id - On-chain algorithm ID.
 * @returns Keyring type, or undefined if unsupported.
 */
export function getPQKeyringType(id: number): string | undefined {
  return Object.keys(PQ_ALGORITHM_IDS_BY_KEYRING_TYPE).find(
    (keyringType) => PQ_ALGORITHM_IDS_BY_KEYRING_TYPE[keyringType] === id,
  );
}

/**
 * Whether a keyring holds post-quantum frame account keys.
 *
 * @param keyringType - Keyring type.
 * @returns True if the keyring type is a supported post-quantum keyring.
 */
export function isPQKeyringType(keyringType: string): boolean {
  return keyringType in PQ_ALGORITHM_IDS_BY_KEYRING_TYPE;
}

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
}): FrameSignatureData[] {
  return [
    {
      // eslint-disable-next-line id-denylist -- EIP-8141 field name
      msg: '0x',
      scheme: SignatureScheme.Arbitrary,
      signature:
        signature === '0x'
          ? '0x'
          : add0x(remove0x(publicKey) + remove0x(signature)),
      signer: '0x',
    },
  ];
}
