import {
  add0x,
  bytesToHex,
  concatBytes,
  hexToBytes,
  remove0x,
} from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { keccak256 } from 'ethereum-cryptography/keccak';

import { FrameFlags, FrameMode, SignatureScheme } from '../../constants.js';
import type { FrameAccount } from '../../types.js';
import { PQ_ACCOUNT_CONFIG } from './config.js';

/** VERIFY frame data must be non-empty so the account takes the verify path. */
const VERIFY_FRAME_DATA: Hex = '0x01';

/**
 * Experimental post-quantum account.
 *
 * A minimal contract deployed by a CREATE2 factory, whose address commits to
 * the keccak256 hash of its public key. Its VERIFY frame reads a single
 * ARBITRARY signature entry holding `publicKey || signature` and checks it
 * with the ML-DSA-44 precompile.
 */
export const PQ_ACCOUNT: FrameAccount = {
  getSignatures: ({ publicKey, signature }) => [
    {
      message: '0x',
      scheme: SignatureScheme.Arbitrary,
      signature:
        signature === '0x'
          ? '0x'
          : add0x(remove0x(publicKey) + remove0x(signature)),
      signer: '0x',
    },
  ],

  getValidationFrames: ({ isDeployed, publicKey }) => [
    ...(isDeployed
      ? []
      : [
          {
            data: getPQKeyHash(publicKey),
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
 * @returns CREATE2 address deployed by the factory.
 */
export function getPQAccountAddress(publicKey: Hex): Hex {
  const keyHash = hexToBytes(getPQKeyHash(publicKey));
  const initCodeHash = keccak256(
    concatBytes([hexToBytes(PQ_ACCOUNT_CONFIG.initCode), keyHash]),
  );

  const hash = keccak256(
    concatBytes([
      new Uint8Array([0xff]),
      hexToBytes(PQ_ACCOUNT_CONFIG.factoryAddress),
      keyHash,
      initCodeHash,
    ]),
  );

  return add0x(remove0x(bytesToHex(hash)).slice(24));
}
