import { add0x } from '@metamask/utils';
import type { Hex } from '@metamask/utils';

import {
  getPQClaimKey,
  getPQProof,
  getPQSignatureLength,
} from '../utils/pq-algorithm.js';
import { decodeSigners, encodeCall } from './abi.js';
import {
  PQ_SIGNER_VERIFIERS,
  getPQScaChain,
  getPQSignerVerifierKeyringType,
  isPublicKeySigner,
} from './config.js';

/** Get a contract's code. */
export type PQGetCode = (address: Hex) => Promise<Hex | undefined>;

/** Run an `eth_call`. */
export type PQCall = (request: { data: Hex; to: Hex }) => Promise<Hex>;

/** Post-quantum signer of an EOA delegated to the PQ Lean DeleGator. */
export type PQEOASigner = {
  /** Whether the EOA disabled its ECDSA authority. */
  isECDSADisabled: boolean;

  /** Type of the keyring holding the key. */
  keyringType: string;

  /** Public key. */
  publicKey: Hex;

  /** ERC-7913 verifier of the key. */
  verifier: Hex;
};

/** Length of an EIP-7702 or EIP-7851 delegation indicator, in hex. */
const DELEGATION_INDICATOR_LENGTH = 48;

/**
 * Get the post-quantum signer of an EOA, if it is delegated to the PQ Lean
 * DeleGator and its only signer is the key of one of the wallet's
 * post-quantum keyrings for it.
 *
 * @param request - Request.
 * @param request.call - Run an `eth_call`.
 * @param request.chainId - Chain ID.
 * @param request.code - Code of the EOA.
 * @param request.from - The EOA.
 * @param request.getPublicKey - Get the key of a keyring for the EOA, or
 * throw if it has none.
 * @param request.keyringTypes - Types of the wallet's keyrings.
 * @returns Signer, or undefined if none.
 */
export async function getPQEOASigner({
  call,
  chainId,
  code,
  from,
  getPublicKey,
  keyringTypes,
}: {
  call: PQCall;
  chainId: Hex;
  code?: string;
  from: Hex;
  getPublicKey: (keyringType: string) => Promise<Hex>;
  keyringTypes: string[];
}): Promise<PQEOASigner | undefined> {
  const chain = getPQScaChain(chainId);
  const target = getDelegationTarget(code);

  if (
    !chain ||
    !target ||
    target.address.toLowerCase() !== chain.delegator.toLowerCase()
  ) {
    return undefined;
  }

  const signers = decodeSigners(
    await call({ data: encodeCall('signers'), to: from }),
  );

  if (signers.length !== 1) {
    return undefined;
  }

  const [{ key, verifier }] = signers;
  const keyringType = getPQSignerVerifierKeyringType(verifier);

  if (
    !keyringType ||
    !chain.keyringTypes.includes(keyringType) ||
    !keyringTypes.includes(keyringType)
  ) {
    return undefined;
  }

  let publicKey: Hex;

  try {
    publicKey = await getPublicKey(keyringType);
  } catch {
    // The keyring has no key for the EOA, such as if not of an SRP.
    return undefined;
  }

  if (getPQSignerKey(keyringType, publicKey).toLowerCase() !== key) {
    return undefined;
  }

  const isECDSADisabled =
    target.prefix === '0xef0101' ||
    BigInt(
      (await call({ data: encodeCall('isECDSADisabled'), to: from })) || '0x0',
    ) !== 0n;

  return {
    isECDSADisabled,
    keyringType,
    publicKey,
    verifier: PQ_SIGNER_VERIFIERS[keyringType],
  };
}

/**
 * Get the ERC-7913 key of a post-quantum public key as a signer of the PQ
 * Lean DeleGator: the public key for leanSPHINCS, else its EIP-8141 claim key.
 *
 * @param keyringType - Type of the keyring holding the key.
 * @param publicKey - Public key.
 * @returns Signer key.
 */
export function getPQSignerKey(keyringType: string, publicKey: Hex): Hex {
  return isPublicKeySigner(keyringType)
    ? (publicKey.toLowerCase() as Hex)
    : getPQClaimKey(keyringType, publicKey);
}

/**
 * Get the ERC-7913 signature of a post-quantum signer, verified by its
 * verifier: the signature for leanSPHINCS, else its PROOF frame proof.
 *
 * @param request - Request.
 * @param request.keyringType - Type of the keyring holding the key.
 * @param request.publicKey - Public key.
 * @param request.signature - Signature, or undefined for its length.
 * @returns Signature, or its length before signing.
 */
export function getPQSignerSignature({
  keyringType,
  publicKey,
  signature,
}: {
  keyringType: string;
  publicKey: Hex;
  signature?: Hex;
}): Hex | number {
  if (isPublicKeySigner(keyringType)) {
    return signature ?? getPQSignatureLength(keyringType);
  }

  return getPQProof({ keyringType, publicKey, signature }).proof;
}

/**
 * Get the types of the post-quantum keyrings whose keys are supported on a
 * chain: the PQ Lean DeleGator and the algorithm's verifier are deployed.
 *
 * @param request - Request.
 * @param request.chainId - Chain ID.
 * @param request.getCode - Get a contract's code.
 * @returns Supported keyring types.
 */
export async function getPQSupportedKeyringTypes({
  chainId,
  getCode,
}: {
  chainId: Hex;
  getCode: PQGetCode;
}): Promise<string[]> {
  const chain = getPQScaChain(chainId);

  if (!chain) {
    return [];
  }

  const hasCode = async (address: Hex): Promise<boolean> => {
    const code = await getCode(address);
    return Boolean(code && code !== '0x');
  };

  if (!(await hasCode(chain.delegator))) {
    return [];
  }

  const supported = await Promise.all(
    chain.keyringTypes.map((keyringType) =>
      hasCode(PQ_SIGNER_VERIFIERS[keyringType]),
    ),
  );

  return chain.keyringTypes.filter((_type, index) => supported[index]);
}

/**
 * Whether an address is the PQ Lean DeleGator on a chain.
 *
 * @param chainId - Chain ID.
 * @param address - Address.
 * @returns True if the address is the delegator.
 */
export function isPQDelegator(chainId: Hex, address?: string): boolean {
  return (
    Boolean(address) &&
    getPQScaChain(chainId)?.delegator.toLowerCase() === address?.toLowerCase()
  );
}

/**
 * Get the PQ Lean DeleGator of a chain.
 *
 * @param chainId - Chain ID.
 * @returns Delegator address, if supported on the chain.
 */
export function getPQDelegatorAddress(chainId: Hex): Hex | undefined {
  return getPQScaChain(chainId)?.delegator;
}

/**
 * Parse an EIP-7702 (`0xef0100`) or EIP-7851 (`0xef0101`) delegation
 * indicator.
 *
 * @param code - Account code.
 * @returns Indicator prefix and target, or undefined if not an indicator.
 */
export function getDelegationTarget(
  code?: string,
): { address: Hex; prefix: '0xef0100' | '0xef0101' } | undefined {
  const normalized = add0x(code?.toLowerCase() ?? '');

  if (normalized.length !== DELEGATION_INDICATOR_LENGTH) {
    return undefined;
  }

  const prefix = normalized.slice(0, 8);

  if (prefix !== '0xef0100' && prefix !== '0xef0101') {
    return undefined;
  }

  return { address: add0x(normalized.slice(8)), prefix };
}
