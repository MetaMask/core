import type { Hex } from '@metamask/utils';

/**
 * Transaction type a chain sends post-quantum transactions with, which
 * determines how they are encoded.
 */
export enum PQTransactionType {
  /**
   * EIP-8430 transactions (type 0x79), as on Base. EOAs delegated to the PQ
   * Lean DeleGator register post-quantum signers, which the node
   * authenticates the transaction sender with.
   */
  EIP8430 = 'eip8430',

  /**
   * EIP-8141 frame transactions. PQ accounts and EOAs delegated to the PQ
   * Lean DeleGator prove post-quantum claims with protocol verifiers, and
   * validate them against the signers in their own storage.
   */
  EIP8141 = 'eip8141',

  /**
   * Type 0x40 transactions with FLEX_AUTH, as on Monad. Native post-quantum
   * accounts whose address commits to the scheme and key.
   */
  FlexAuth = 'flex-auth',
}

/** Post-quantum support of a chain. */
export type PQChain = {
  /** Transaction type of post-quantum transactions. */
  transactionType: PQTransactionType;
};

/**
 * Post-quantum support of the local devnets, keyed by chain ID. Their smart
 * contract account support is in the `sca` module.
 *
 * Hardcoded for the PoC. In production this would be a signed, per-chain
 * remote feature flag.
 */
export const PQ_CHAINS: Record<Hex, PQChain> = {
  // Frame PQ devnet.
  '0x539': { transactionType: PQTransactionType.EIP8141 },

  // Base PQ devnet.
  '0x509d889': { transactionType: PQTransactionType.EIP8430 },

  // Monad PQ devnet.
  '0x4eaf': { transactionType: PQTransactionType.FlexAuth },

  // Hegota devnet-0.
  '0x2a0f1895': { transactionType: PQTransactionType.EIP8141 },
};

/**
 * Get the post-quantum support of a chain.
 *
 * @param chainId - Chain ID.
 * @returns Post-quantum support, if any.
 */
export function getPQChain(chainId: Hex): PQChain | undefined {
  return PQ_CHAINS[chainId.toLowerCase() as Hex];
}

/**
 * Get the transaction type a chain sends post-quantum transactions with.
 *
 * @param chainId - Chain ID.
 * @returns Transaction type, if any.
 */
export function getPQTransactionType(
  chainId: Hex,
): PQTransactionType | undefined {
  return getPQChain(chainId)?.transactionType;
}
