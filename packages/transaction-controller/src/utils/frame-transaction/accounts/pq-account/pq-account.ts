import {
  add0x,
  bytesToHex,
  concatBytes,
  hexToBytes,
  remove0x,
} from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { keccak256 } from 'ethereum-cryptography/keccak';

import { FrameFlags, FrameMode } from '../../constants.js';
import type { FrameAccount } from '../../types.js';
import { getPQAlgorithmId } from '../pq-algorithm.js';
import { getPQSignatures } from '../signatures.js';
import { PQ_ACCOUNT_CONFIG } from './config.js';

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
              executionGas: PQ_ACCOUNT_CONFIG.deployFrameGas.execution,
              flags: FrameFlags.None,
              mode: FrameMode.Default,
              stateGas: PQ_ACCOUNT_CONFIG.deployFrameGas.state,
              target: PQ_ACCOUNT_CONFIG.factoryAddress,
              value: 0n,
            },
          ]),
      {
        data: VERIFY_FRAME_DATA,
        executionGas: PQ_ACCOUNT_CONFIG.verifyFrameGas.execution,
        flags: FrameFlags.ApproveExecutionAndPayment,
        mode: FrameMode.Verify,
        stateGas: PQ_ACCOUNT_CONFIG.verifyFrameGas.state,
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
 * Get the counterfactual PQ account address for a public key.
 *
 * @param publicKey - Public key.
 * @param keyringType - Type of the keyring holding the key.
 * @returns CREATE2 address deployed by the factory.
 */
export function getPQAccountAddress(publicKey: Hex, keyringType: string): Hex {
  const key = getPQAccountKey(publicKey, keyringType);
  const initCodeHash = keccak256(
    concatBytes([hexToBytes(PQ_ACCOUNT_CONFIG.initCode), key]),
  );
  const hash = keccak256(
    concatBytes([
      new Uint8Array([0xff]),
      hexToBytes(PQ_ACCOUNT_CONFIG.factoryAddress),
      keccak256(key),
      initCodeHash,
    ]),
  );
  return add0x(remove0x(bytesToHex(hash)).slice(24));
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
