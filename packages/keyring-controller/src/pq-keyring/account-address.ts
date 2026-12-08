import { bytesToHex, concatBytes, hexToBytes } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { keccak_256 as keccak256 } from '@noble/hashes/sha3';

/**
 * Stateless CREATE2 factory deploying post-quantum frame accounts, on the
 * local devnet.
 *
 * Hardcoded for the PoC; must match the factory the TransactionController
 * deploys accounts with. In production this would be a signed remote feature
 * flag.
 */
export const PQ_ACCOUNT_FACTORY = {
  address: '0x57Be249256bEC2F121007744fF64D139975f5E0c' as Hex,

  /** Account init code; the factory appends the account key. */
  initCode:
    '0x604060a48060155f398138603f19018239015ff3fe361560a257604038603f190161200039612000516120205190806001146093576002146029575f80fd5b601390611e3c9060205b60015fb4608f57828101928360035fb403608f575f9081838180b56008b083528260208101b55f2003608f576020915f836120009382855201915afa15608f5760203d03608f5760016120005103608f576006600ab0b35f80aa005b5f80fd5b50601290610974906105206033565b00' as Hex,
};

/**
 * Get the counterfactual address of the post-quantum frame account for a
 * public key, deployed by the factory with salt
 * `keccak256(algorithmId || keccak256(publicKey))`.
 *
 * @param publicKey - Public key.
 * @param algorithmId - On-chain ID of the signature algorithm.
 * @returns Account address.
 */
export function getPQAccountAddress(publicKey: Hex, algorithmId: number): Hex {
  const algorithmWord = new Uint8Array(32);
  algorithmWord[31] = algorithmId;

  const key = concatBytes([algorithmWord, keccak256(hexToBytes(publicKey))]);

  const hash = keccak256(
    concatBytes([
      new Uint8Array([0xff]),
      hexToBytes(PQ_ACCOUNT_FACTORY.address),
      keccak256(key),
      keccak256(concatBytes([hexToBytes(PQ_ACCOUNT_FACTORY.initCode), key])),
    ]),
  );

  return bytesToHex(hash.slice(12));
}
