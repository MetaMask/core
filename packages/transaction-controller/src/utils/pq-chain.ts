import type { Hex } from '@metamask/utils';

/**
 * Transaction type a chain sends post-quantum transactions with, which
 * determines how they are encoded.
 */
export enum PQTransactionType {
  /**
   * EIP-8430 transactions (type 0x79), as on Base. EOAs register
   * post-quantum keys as actors in the canonical EIP-8130 Keystore, which
   * the node authenticates the transaction sender with.
   */
  EIP8430 = 'eip8430',

  /**
   * EIP-8141 frame transactions. PQ accounts and EOAs upgraded with EIP-7702
   * prove post-quantum claims with protocol verifiers, and validate them
   * against the EIP-8130 Keystore records in their own storage.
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
  /**
   * EIP-8130 Keystore authenticators of the post-quantum algorithms, keyed
   * by the type of the keyring holding their keys.
   */
  authenticators: Record<string, Hex>;

  /** EIP-7702 delegation target of upgrades registering post-quantum keys. */
  delegator?: Hex;

  /** Canonical EIP-8130 Keystore. */
  keystore?: Hex;

  /** Transaction type of post-quantum transactions. */
  transactionType: PQTransactionType;
};

/** Canonical EIP-8130 Keystore, deployed with CREATE2. */
const KEYSTORE: Hex = '0x813012Bd8D971928475235BBac6F0488c4A100AC';

/**
 * Post-quantum support of the local devnets, keyed by chain ID.
 *
 * Hardcoded for the PoC. In production this would be a signed, per-chain
 * remote feature flag, like the EIP-7702 upgrade contracts, with the
 * contracts' code checked over RPC.
 */
export const PQ_CHAINS: Record<Hex, PQChain> = {
  // Frame PQ devnet.
  '0x539': {
    authenticators: {
      'ML-DSA-65 Keyring': '0xf891819cEdF11cdedDAACB18651289E9a2e28739',
      'leanSPHINCS Keyring': '0xC4A8Ca7Cd1cbF6252A9750D4A6697817cD7cbEb3',
      'SLH-DSA-SHA2-128s Keyring': '0xc1B68904f30dfE493dc12BA660151eb08F7C833D',
    },
    delegator: '0xfC06B0682304F296Ae04C1c255C3a734d55c1a45',
    keystore: KEYSTORE,
    transactionType: PQTransactionType.EIP8141,
  },

  // Base PQ devnet.
  '0x509d889': {
    authenticators: {
      'ML-DSA-65 Keyring': '0xe5391806C1AbA7ae89Bec48116fe6b310c9616eD',
      'SLH-DSA-SHA2-128s Keyring': '0x2d9DB28198F39f887060A56f09Ff9734a0c226eF',
    },
    delegator: '0xE162E79ae2Ff7Bf7BaaD4a0Ae48aBe91AbC321b4',
    keystore: KEYSTORE,
    transactionType: PQTransactionType.EIP8430,
  },

  // Monad PQ devnet.
  '0x4eaf': {
    authenticators: {},
    transactionType: PQTransactionType.FlexAuth,
  },

  // Hegota devnet-0, whose only post-quantum verifier is leanSPHINCS.
  '0x2a0f1895': {
    authenticators: {
      'leanSPHINCS Keyring': '0xC4A8Ca7Cd1cbF6252A9750D4A6697817cD7cbEb3',
    },
    delegator: '0xc8c4f583995aE3D45EdB7C61e0A29DCeEf83Bd2C',
    keystore: KEYSTORE,
    transactionType: PQTransactionType.EIP8141,
  },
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
