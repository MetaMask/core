import { add0x, bytesToHex, hexToBytes, remove0x } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { keccak256 } from 'ethereum-cryptography/keccak';

import { FrameFlags, FrameMode } from '../../constants.js';
import type { FrameAccount } from '../../types.js';
import { getMLDSASignatures } from '../ml-dsa.js';
import { PQ_7702_ACCOUNT_CONFIG } from './config.js';

/** `registerPQKey(bytes32)` selector. */
const REGISTER_PQ_KEY_SELECTOR = '0x6f2ac11c';

/** `pqKeyHash()` selector. */
export const PQ_KEY_HASH_SELECTOR: Hex = '0xe10e6a89';

/** `validateFrame()` selector, the VERIFY frame entry point. */
const VALIDATE_FRAME_SELECTOR: Hex = '0x634b01e8';

/**
 * Experimental EOA upgraded with EIP-7702 to the PQ EIP-7702 DeleGator.
 *
 * The EOA keeps its address and registers the keccak256 hash of an ML-DSA-44
 * public key. Its VERIFY frame calls `validateFrame()` on itself, which checks
 * a single ARBITRARY signature entry holding `publicKey || signature`.
 */
export const PQ_7702_ACCOUNT: FrameAccount = {
  getSignatures: getMLDSASignatures,

  getValidationFrames: () => [
    {
      data: VALIDATE_FRAME_SELECTOR,
      executionGas: PQ_7702_ACCOUNT_CONFIG.verifyFrameGas.execution,
      flags: FrameFlags.ApproveExecutionAndPayment,
      mode: FrameMode.Verify,
      stateGas: PQ_7702_ACCOUNT_CONFIG.verifyFrameGas.state,
      value: 0n,
    },
  ],
};

/**
 * Get the PQ EIP-7702 DeleGator address on a chain.
 *
 * @param chainId - Chain ID.
 * @returns Delegator address, if supported on the chain.
 */
export function getPQ7702DelegatorAddress(chainId: Hex): Hex | undefined {
  return PQ_7702_ACCOUNT_CONFIG.delegatorAddresses[
    chainId.toLowerCase() as Hex
  ];
}

/**
 * Get the call data registering a post-quantum key on an upgraded EOA, sent
 * to the EOA itself in the EIP-7702 upgrade transaction.
 *
 * @param publicKey - ML-DSA-44 public key.
 * @returns `registerPQKey(keccak256(publicKey))` call data.
 */
export function getPQ7702RegisterKeyData(publicKey: Hex): Hex {
  const keyHash = bytesToHex(keccak256(hexToBytes(publicKey)));
  return add0x(remove0x(REGISTER_PQ_KEY_SELECTOR) + remove0x(keyHash));
}

/**
 * Whether call data registers a post-quantum key on an upgraded EOA.
 *
 * @param data - Call data.
 * @returns True if the data calls `registerPQKey`.
 */
export function isPQ7702RegisterKeyData(data?: string): boolean {
  return Boolean(data?.toLowerCase().startsWith(REGISTER_PQ_KEY_SELECTOR));
}
