import { bytesToHex, concatBytes, hexToBytes } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { keccak_256 as keccak256 } from '@noble/hashes/sha3';

/**
 * Deterministic deployment proxy, which creates the post-quantum frame
 * accounts with CREATE2 and a zero salt.
 */
export const DETERMINISTIC_DEPLOYER: Hex =
  '0x4e59b44847b379578588920ca78fbf26c0b4956c';

/**
 * PQ EIP-7702 DeleGator on the local devnet, the implementation of the
 * account's ERC-1167 proxy.
 *
 * Hardcoded for the PoC; must match the accounts the TransactionController
 * creates. In production this would be a signed remote feature flag.
 */
export const PQ_DELEGATOR_ADDRESS: Hex =
  '0xfC06B0682304F296Ae04C1c255C3a734d55c1a45';

/**
 * Init code template of the account, the delegation framework's
 * `PQAccountInit`. Followed by the delegator, authenticator and actor ID, it
 * writes the key's EIP-8130 Keystore records into the account's own storage,
 * as the Keystore's `createAccount` would, and returns an ERC-1167 proxy to
 * the delegator.
 */
export const PQ_ACCOUNT_INIT_TEMPLATE: Hex =
  '0x606038605f19015f395f805160208051604080518086528584528186208452308087528287206001600160a01b0385169055600185528287207001000000000000000100000000000000009055848752938052606092831b6001600160601b03191690915292937f7427678b205ea26cd22254b5ebdc924c4bf6f9bb78e436872e49599e979635599190a369363d3d373d3d3d363d7360b01b5f90815260609190911b6001600160601b031916600a526e5af43d82803e903d91602b57fd5bf360881b601e52602d90f3';

/**
 * Get the init code of the post-quantum frame account for a public key, with
 * the key as its only actor, an unrestricted admin with the algorithm's
 * authenticator.
 *
 * @param request - Request.
 * @param request.authenticator - EIP-8130 authenticator of the algorithm.
 * @param request.publicKey - Public key, whose keccak256 hash is the actor ID.
 * @returns Init code.
 */
export function getPQAccountInitCode({
  authenticator,
  publicKey,
}: {
  authenticator: Hex;
  publicKey: Hex;
}): Hex {
  return bytesToHex(
    concatBytes([
      hexToBytes(PQ_ACCOUNT_INIT_TEMPLATE),
      pad32(hexToBytes(PQ_DELEGATOR_ADDRESS)),
      pad32(hexToBytes(authenticator)),
      keccak256(hexToBytes(publicKey)),
    ]),
  );
}

/**
 * Get the counterfactual address of the post-quantum frame account for a
 * public key, created by the deterministic deployer from the init code of
 * {@link getPQAccountInitCode}.
 *
 * @param request - Request.
 * @param request.authenticator - EIP-8130 authenticator of the algorithm.
 * @param request.publicKey - Public key, whose keccak256 hash is the actor ID.
 * @returns Account address.
 */
export function getPQAccountAddress({
  authenticator,
  publicKey,
}: {
  authenticator: Hex;
  publicKey: Hex;
}): Hex {
  const initCode = getPQAccountInitCode({ authenticator, publicKey });

  const hash = keccak256(
    concatBytes([
      new Uint8Array([0xff]),
      hexToBytes(DETERMINISTIC_DEPLOYER),
      new Uint8Array(32),
      keccak256(hexToBytes(initCode)),
    ]),
  );

  return bytesToHex(hash.slice(12));
}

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

/**
 * Left-pad bytes to 32 bytes.
 *
 * @param bytes - Bytes.
 * @returns Padded bytes.
 */
function pad32(bytes: Uint8Array): Uint8Array {
  return concatBytes([new Uint8Array(32 - bytes.length), bytes]);
}
