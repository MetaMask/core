/**
 * On-chain IDs of the post-quantum signature algorithms of frame accounts,
 * keyed by the type of the keyring holding their keys. The ID identifies the
 * algorithm in the PQ account factory and the PQ EIP-7702 DeleGator.
 */
const PQ_ALGORITHM_IDS_BY_KEYRING_TYPE: Record<string, number> = {
  'ML-DSA-44 Keyring': 1,
  'leanSPHINCS Keyring': 2,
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
