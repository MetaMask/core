import {
  LEANSPHINCS_VERIFIER,
  MLDSA44_VERIFIER,
  SLHDSA_VERIFIER,
  getProtocolVerifierGas,
} from '@ethereumjs/tx-v10';
import { add0x, bytesToHex, hexToBytes, remove0x } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { keccak256 } from 'ethereum-cryptography/keccak';

import type { FrameProof } from './frame.js';

/** EIP-8141 protocol verifier of a post-quantum signature algorithm. */
type PQVerifier = {
  /** Whether the claim key is the keccak256 hash of the public key. */
  isKeyHashed: boolean;

  /** Whether the proof is the public key followed by the signature. */
  isPublicKeyInProof: boolean;

  /** Signature length in bytes. */
  signatureLength: number;

  /** Verifier address. */
  verifier: Hex;
};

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

/** Protocol verifiers of the post-quantum algorithms, keyed by keyring type. */
const PQ_VERIFIERS_BY_KEYRING_TYPE: Record<string, PQVerifier> = {
  'ML-DSA-44 Keyring': {
    isKeyHashed: true,
    isPublicKeyInProof: true,
    signatureLength: 2420,
    verifier: MLDSA44_VERIFIER as Hex,
  },
  'leanSPHINCS Keyring': {
    isKeyHashed: false,
    isPublicKeyInProof: false,
    signatureLength: 7740,
    verifier: LEANSPHINCS_VERIFIER as Hex,
  },
  'SLH-DSA-SHA2-128s Keyring': {
    isKeyHashed: false,
    isPublicKeyInProof: false,
    signatureLength: 7856,
    verifier: SLHDSA_VERIFIER as Hex,
  },
};

/** Warm access charge of the verifier at PROOF frame entry. */
const PROOF_FRAME_ACCESS_GAS = 100;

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
 * Get the EIP-8141 claim key of a post-quantum public key, which its
 * protocol verifier proves the signature hash for and its EIP-8130 Keystore
 * authenticator checks with HASCLAIM.
 *
 * @param keyringType - Type of the keyring holding the key.
 * @param publicKey - Public key.
 * @returns 32-byte claim key.
 */
export function getPQClaimKey(keyringType: string, publicKey: Hex): Hex {
  return getVerifier(keyringType).isKeyHashed
    ? bytesToHex(keccak256(hexToBytes(publicKey)))
    : publicKey;
}

/**
 * Get the PROOF frame proof of a post-quantum signature of the signature
 * hash, or its zero-filled placeholder before signing.
 *
 * @param request - Request.
 * @param request.keyringType - Type of the keyring holding the key.
 * @param request.publicKey - Public key.
 * @param request.signature - Signature, or undefined before signing.
 * @returns Proof.
 */
export function getPQProof({
  keyringType,
  publicKey,
  signature,
}: {
  keyringType: string;
  publicKey: Hex;
  signature?: Hex;
}): FrameProof {
  const { isPublicKeyInProof, signatureLength, verifier } =
    getVerifier(keyringType);

  const prefix = isPublicKeyInProof ? remove0x(publicKey) : '';

  return {
    gasLimit: getPQProofFrameGas(keyringType),
    key: getPQClaimKey(keyringType, publicKey),
    proof:
      signature === undefined
        ? prefix.length / 2 + signatureLength
        : add0x(prefix + remove0x(signature)),
    verifier,
  };
}

/**
 * Get the execution gas limit of the PROOF frame of a post-quantum
 * algorithm, its verifier's cost and warm access.
 *
 * @param keyringType - Type of the keyring holding the key.
 * @returns Gas limit.
 */
export function getPQProofFrameGas(keyringType: string): number {
  const { verifier } = getVerifier(keyringType);

  return (getProtocolVerifierGas(verifier) ?? 0) + PROOF_FRAME_ACCESS_GAS;
}

/**
 * Get the protocol verifier of a post-quantum keyring's keys.
 *
 * @param keyringType - Keyring type.
 * @returns Verifier.
 * @throws If the keyring type is unsupported.
 */
function getVerifier(keyringType: string): PQVerifier {
  const verifier = PQ_VERIFIERS_BY_KEYRING_TYPE[keyringType];

  if (!verifier) {
    throw new Error(`Unsupported post-quantum keyring type: ${keyringType}`);
  }

  return verifier;
}
