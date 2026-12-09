import { bytesToHex, concatBytes, hexToBytes } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { keccak256 } from 'ethereum-cryptography/keccak';

import { FrameFlags, FrameMode } from './frame.js';
import type { FrameAccount } from './frame.js';
import { getPQAlgorithmId, getPQSignatures } from './pq-algorithm.js';

/**
 * Deployment config of the PQ account on the local devnet.
 *
 * Hardcoded for the PoC. In production these would be signed, per-chain
 * remote feature flags, like the EIP-7702 upgrade contracts.
 */
export const PQ_ACCOUNT_CONFIG = {
  /** Gas limits of the frame deploying the account through the factory. */
  deployFrameGas: { execution: 63_000, state: 500_000 },

  /**
   * Stateless CREATE2 factory deploying PQ accounts of any supported
   * algorithm, with salt `keccak256(algorithm || keyHash)`. Must match the
   * factory the PQ keyrings derive account addresses from.
   */
  factoryAddress: '0x57Be249256bEC2F121007744fF64D139975f5E0c' as Hex,

  /**
   * Account init code; the factory appends the 32-byte algorithm ID and key
   * hash.
   */
  initCode:
    '0x604060a48060155f398138603f19018239015ff3fe361560a257604038603f190161200039612000516120205190806001146093576002146029575f80fd5b601390611e3c9060205b60015fb4608f57828101928360035fb403608f575f9081838180b56008b083528260208101b55f2003608f576020915f836120009382855201915afa15608f5760203d03608f5760016120005103608f576006600ab0b35f80aa005b5f80fd5b50601290610974906105206033565b00' as Hex,

  /** Gas limits of the VERIFY frame; with the deploy frame, must fit the 100k mempool validation cap. */
  verifyFrameGas: { execution: 36_000, state: 0 },
};

/** VERIFY frame data must be non-empty so the account takes the verify path. */
const VERIFY_FRAME_DATA: Hex = '0x01';

/**
 * Get the experimental post-quantum account for the keys of a keyring type.
 *
 * A minimal contract deployed by a CREATE2 factory, whose address commits to
 * its algorithm and the keccak256 hash of its public key. Its VERIFY frame
 * reads a single ARBITRARY signature entry holding `publicKey || signature`
 * and checks it with the algorithm's precompile.
 *
 * @param keyringType - Type of the keyring holding the key, which determines
 * the signature algorithm.
 * @returns Frame account.
 */
export function getPQAccount(keyringType: string): FrameAccount {
  return {
    getSignatures: getPQSignatures,

    getValidationFrames: ({ isDeployed, publicKey }) => [
      ...(isDeployed
        ? []
        : [
            {
              data: bytesToHex(getPQAccountKey(publicKey, keyringType)),
              gasLimit: PQ_ACCOUNT_CONFIG.deployFrameGas.execution,
              flags: FrameFlags.None,
              mode: FrameMode.Default,
              stateGasLimit: PQ_ACCOUNT_CONFIG.deployFrameGas.state,
              target: PQ_ACCOUNT_CONFIG.factoryAddress,
              value: 0n,
            },
          ]),
      {
        data: VERIFY_FRAME_DATA,
        gasLimit: PQ_ACCOUNT_CONFIG.verifyFrameGas.execution,
        flags: FrameFlags.ApproveExecutionAndPayment,
        mode: FrameMode.Verify,
        stateGasLimit: PQ_ACCOUNT_CONFIG.verifyFrameGas.state,
        value: 0n,
      },
    ],
  };
}

/**
 * Get the key hash committed to by a PQ account.
 *
 * @param publicKey - Public key.
 * @returns keccak256 of the public key.
 */
export function getPQKeyHash(publicKey: Hex): Hex {
  return bytesToHex(keccak256(hexToBytes(publicKey)));
}

/**
 * Get the 64-byte account key, `algorithm || keyHash`, passed to the factory
 * and appended to the account code.
 *
 * @param publicKey - Public key.
 * @param keyringType - Type of the keyring holding the key.
 * @returns Account key.
 */
function getPQAccountKey(publicKey: Hex, keyringType: string): Uint8Array {
  const algorithmWord = new Uint8Array(32);
  algorithmWord[31] = getPQAlgorithmId(keyringType);

  return concatBytes([algorithmWord, hexToBytes(getPQKeyHash(publicKey))]);
}
