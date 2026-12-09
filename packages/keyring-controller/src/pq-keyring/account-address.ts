import { bytesToHex, concatBytes, hexToBytes } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { keccak_256 as keccak256 } from '@noble/hashes/sha3';

/**
 * Creation of post-quantum frame accounts with the canonical EIP-8130
 * Keystore's `createAccount`, on the local devnet.
 *
 * Hardcoded for the PoC; must match the accounts the TransactionController
 * creates. In production this would be a signed remote feature flag.
 */
export const PQ_ACCOUNT_KEYSTORE = {
  /** Canonical EIP-8130 Keystore. */
  address: '0x813012Bd8D971928475235BBac6F0488c4A100AC' as Hex,

  /** Account code, an ERC-1167 proxy to the PQ EIP-7702 DeleGator. */
  code: '0x363d3d373d3d3d363d73f270a40e88cc774d18ecfce416621e37c4cbfb1d5af43d82803e903d91602b57fd5bf3' as Hex,

  /** `createAccount` user salt. */
  userSalt: `0x${'00'.repeat(32)}`,
};

/**
 * Get the counterfactual address of the post-quantum frame account for a
 * public key, created by the Keystore with the key as its only actor, an
 * unrestricted admin with the algorithm's authenticator.
 *
 * @param publicKey - Public key, whose keccak256 hash is the actor ID.
 * @param authenticator - EIP-8130 authenticator of the algorithm.
 * @returns Account address.
 */
export function getPQAccountAddress(publicKey: Hex, authenticator: Hex): Hex {
  const actor = keccak256(
    concatBytes([
      keccak256(hexToBytes(publicKey)),
      hexToBytes(authenticator),
      new Uint8Array(2),
    ]),
  );

  const code = hexToBytes(PQ_ACCOUNT_KEYSTORE.code);
  const length = hexToBytes(code.length.toString(16).padStart(4, '0'));

  const deploymentCode = concatBytes([
    new Uint8Array([0x61]),
    length,
    hexToBytes('0x600e600039'),
    new Uint8Array([0x61]),
    length,
    hexToBytes('0x6000f3'),
    code,
  ]);

  const salt = keccak256(
    concatBytes([hexToBytes(PQ_ACCOUNT_KEYSTORE.userSalt), keccak256(actor)]),
  );

  const hash = keccak256(
    concatBytes([
      new Uint8Array([0xff]),
      hexToBytes(PQ_ACCOUNT_KEYSTORE.address),
      salt,
      keccak256(deploymentCode),
    ]),
  );

  return bytesToHex(hash.slice(12));
}
