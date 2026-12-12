import type { MlDsaLevel } from './ml-dsa.js';
import { sign as mlDsaSign, verify as mlDsaVerify } from './ml-dsa.js';
import { encodeLengthPrefixed, toUint8Array } from './utils.js';

// A hybrid attestation binds a classical signature (for example a secp256k1
// signature produced for an Ethereum account) to a post-quantum ML-DSA
// signature over the same message. The classical signature keeps working on
// chains that only understand classical cryptography, while the ML-DSA
// signature protects the same intent against an adversary with a quantum
// computer. The classical half is produced and verified by the caller, so this
// module never needs a classical signing dependency.

const DOMAIN = new TextEncoder().encode('metamask.postquantum.hybrid.v1');

/**
 * The classical artifacts that a post-quantum attestation is bound to.
 */
export type HybridBinding = {
  /** The message that the classical signature covers. */
  message: BufferSource;
  /** The classical public key that produced the classical signature. */
  classicalPublicKey: BufferSource;
  /** The classical signature over the message. */
  classicalSignature: BufferSource;
};

/**
 * Options accepted by the hybrid attestation functions.
 */
export type HybridOptions = {
  /** The ML-DSA security level to use. Defaults to 65. */
  level?: MlDsaLevel;
};

/**
 * Build the domain-separated preimage that the ML-DSA signature covers.
 *
 * @param binding - The classical artifacts to bind.
 * @returns The length-prefixed preimage.
 */
function preimage(binding: HybridBinding): Uint8Array<ArrayBuffer> {
  return encodeLengthPrefixed([
    DOMAIN,
    toUint8Array(binding.classicalPublicKey),
    toUint8Array(binding.classicalSignature),
    toUint8Array(binding.message),
  ]);
}

/**
 * Produce a post-quantum attestation that binds a classical signature to an
 * ML-DSA signature over the same message.
 *
 * @param privateKey - The ML-DSA private key.
 * @param binding - The classical message, public key, and signature to bind.
 * @param options - Attestation options.
 * @returns The ML-DSA signature over the bound preimage.
 */
export function attest(
  privateKey: BufferSource,
  binding: HybridBinding,
  options?: HybridOptions,
): Uint8Array<ArrayBuffer> {
  return mlDsaSign(privateKey, preimage(binding), { level: options?.level });
}

/**
 * Verify a post-quantum attestation over a bound classical signature.
 *
 * @param publicKey - The ML-DSA public key.
 * @param attestation - The ML-DSA signature returned by `attest`.
 * @param binding - The classical message, public key, and signature it binds.
 * @param options - Verification options.
 * @returns `true` when the attestation is valid, otherwise `false`.
 */
export function verifyAttestation(
  publicKey: BufferSource,
  attestation: BufferSource,
  binding: HybridBinding,
  options?: HybridOptions,
): boolean {
  return mlDsaVerify(publicKey, attestation, preimage(binding), {
    level: options?.level,
  });
}
