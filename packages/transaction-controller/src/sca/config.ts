import type { Hex } from '@metamask/utils';

/** Smart contract account support of a chain. */
export type PQScaChain = {
  /** DelegationManager redeeming delegations signed by the account. */
  delegationManager: Hex;

  /** PQ Lean DeleGator, the EIP-7702 delegation target and proxy implementation. */
  delegator: Hex;

  /** Types of the post-quantum keyrings whose keys the chain supports. */
  keyringTypes: string[];

  /**
   * Mempool cap of the frame validation prefix execution gas, PROOF and deploy
   * frames included. Defaults to the EIP-8141 placeholder of 100,000.
   */
  maxVerifyGas?: number;

  /**
   * Mempool cap of the frame validation prefix state gas, which a post-quantum
   * account's deploy frame gets. Frames don't spill state gas into execution
   * gas. Defaults to the EIP-8141 cap of 500,000.
   */
  maxVerifyStateGas?: number;
};

/**
 * Deterministic deployment proxy, which deploys the contracts and creates the
 * post-quantum accounts with CREATE2 and a zero salt.
 */
export const DETERMINISTIC_DEPLOYER: Hex =
  '0x4e59b44847b379578588920ca78fbf26c0b4956c';

/** PQ Lean DeleGator, identical on every chain. */
export const PQ_DELEGATOR: Hex = '0xF6f5efD8D5926f82E3fB06bC51fdAF621B4A8746';

/** DelegationManager, identical on every chain. */
export const DELEGATION_MANAGER: Hex =
  '0x78E141FD52ed37EBB239A3F75d1C3B14B05d2724';

/**
 * ERC-7913 verifiers of the post-quantum algorithms, keyed by the type of the
 * keyring holding their keys. Identical on every chain.
 *
 * leanSPHINCS is lean-account's `LeanSphincsVerifier`, verifying in EVM code,
 * whose key is the public key. The others are `PQPrecompileVerifier`s of the
 * devnets' callable precompiles, whose key is the claim key.
 */
export const PQ_SIGNER_VERIFIERS: Record<string, Hex> = {
  'leanSPHINCS Keyring': '0x67c3c9Cd3BcEBE23660B1cff2899E2b4557b6D87',
  'ML-DSA-65 Keyring': '0x215876D757cfe1F6415564728eE64716FF1AC223',
  'SLH-DSA-SHA2-128s Keyring': '0xFEEfC0f0a11430372aD745F4C86C6FeF97b98C08',
};

/** Types of the keyrings whose signer key is the public key. */
const PUBLIC_KEY_SIGNER_KEYRING_TYPES = ['leanSPHINCS Keyring'];

/**
 * Init code template of post-quantum accounts, the delegation framework's
 * `PQLeanAccountInit`. Followed by the delegator, verifier, key length and
 * signer key, it writes the key as the account's only signer and returns an ERC-1167 proxy to
 * the delegator.
 *
 * Keep in sync with the delegation framework's `PQLeanAccountInitCode.TEMPLATE`,
 * as it derives the account addresses.
 */
export const PQ_ACCOUNT_INIT_TEMPLATE: Hex =
  '0x6101716060815f395f519060018060a01b03602051169060405190606082820101381415602083101761014c5760017f5c08e982f7811d8b28e0836222868ad6f68ac86c2eb628c4952fc30085a29b0055827f9f52c2353adb3437ca290773d52fb58f00869183c634f2e509f98adc3dc9db2055600182811b015f5160206101515f395f51905f52555f5160206101515f395f51905f525f5260205f2060205f5282602052601f83019260608460051c935f8019860160051b60400152016040395f5b828110610137575050507fd18aba3fddeecdc42561f261442590a5d090a047ee658eefe7ad6f52094db3c190601f19166040015fa269363d3d373d3d3d363d7360b01b5f90815260609190911b6001600160601b031916600a526e5af43d82803e903d91602b57fd5bf360881b601e52602d90f35b8060019160051b6040015181840155016100c2565b5f80fdfe9f52c2353adb3437ca290773d52fb58f00869183c634f2e509f98adc3dc9db21';

/**
 * Smart contract account support of the local devnets, keyed by chain ID.
 *
 * Hardcoded for the PoC. In production this would be a signed, per-chain
 * remote feature flag, with the contracts' code checked over RPC.
 */
const PQ_SCA_CHAINS: Record<Hex, PQScaChain> = {
  // Frame PQ devnet.
  '0x539': {
    delegationManager: DELEGATION_MANAGER,
    delegator: PQ_DELEGATOR,
    keyringTypes: [
      'ML-DSA-65 Keyring',
      'leanSPHINCS Keyring',
      'SLH-DSA-SHA2-128s Keyring',
    ],
    // Match the devnet mempool, raised from EIP-8141's caps so a leanSPHINCS
    // account can deploy itself and verify in one transaction.
    maxVerifyGas: 1_000_000,
    maxVerifyStateGas: 1_000_000,
  },

  // Base PQ devnet.
  '0x509d889': {
    delegationManager: DELEGATION_MANAGER,
    delegator: PQ_DELEGATOR,
    keyringTypes: ['ML-DSA-65 Keyring', 'SLH-DSA-SHA2-128s Keyring'],
  },

  // Hegota devnet-0, without callable precompiles, so only leanSPHINCS, whose
  // verifier runs in EVM code.
  '0x2a0f1895': {
    delegationManager: DELEGATION_MANAGER,
    delegator: PQ_DELEGATOR,
    keyringTypes: ['leanSPHINCS Keyring'],
  },
};

/**
 * Get the smart contract account support of a chain.
 *
 * @param chainId - Chain ID.
 * @returns Support, if any.
 */
export function getPQScaChain(chainId: Hex): PQScaChain | undefined {
  return PQ_SCA_CHAINS[chainId.toLowerCase() as Hex];
}

/**
 * Get the ERC-7913 verifier of a post-quantum keyring's keys on a chain.
 *
 * @param keyringType - Keyring type.
 * @param chainId - Chain ID.
 * @returns Verifier address.
 * @throws If the keyring type is unsupported on the chain.
 */
export function getPQSignerVerifier(keyringType: string, chainId: Hex): Hex {
  const verifier = getPQScaChain(chainId)?.keyringTypes.includes(keyringType)
    ? PQ_SIGNER_VERIFIERS[keyringType]
    : undefined;

  if (!verifier) {
    throw new Error(
      `Unsupported post-quantum keyring type on ${chainId}: ${keyringType}`,
    );
  }

  return verifier;
}

/**
 * Get the type of the keyring holding the keys of an ERC-7913 verifier.
 *
 * @param verifier - Verifier address.
 * @returns Keyring type, or undefined if unknown.
 */
export function getPQSignerVerifierKeyringType(
  verifier: string,
): string | undefined {
  return Object.entries(PQ_SIGNER_VERIFIERS).find(
    ([, address]) => address.toLowerCase() === verifier.toLowerCase(),
  )?.[0];
}

/**
 * Whether the ERC-7913 key of a post-quantum keyring's signers is the public
 * key, rather than the EIP-8141 claim key.
 *
 * @param keyringType - Keyring type.
 * @returns True if the signer key is the public key.
 */
export function isPublicKeySigner(keyringType: string): boolean {
  return PUBLIC_KEY_SIGNER_KEYRING_TYPES.includes(keyringType);
}
