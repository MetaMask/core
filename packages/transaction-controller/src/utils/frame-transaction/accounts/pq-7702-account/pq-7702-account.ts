import { add0x, bytesToHex, hexToBytes, remove0x } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { keccak256 } from 'ethereum-cryptography/keccak';

import { FrameFlags, FrameMode } from '../../constants.js';
import type { FrameAccount } from '../../types.js';
import { getMLDSASignatures } from '../ml-dsa.js';
import { PQ_7702_ACCOUNT_CONFIG } from './config.js';

/** `registerPQKey(bytes32)` selector. */
const REGISTER_PQ_KEY_SELECTOR = '0x6f2ac11c';

/** `registerPQKeyAndDisableECDSA(bytes32)` selector. */
const REGISTER_PQ_KEY_AND_DISABLE_ECDSA_SELECTOR = '0xb73c86c9';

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
 * Get the PQ EIP-7702 DeleGator address used for upgrades on a chain.
 *
 * @param chainId - Chain ID.
 * @returns Delegator address, if supported on the chain.
 */
export function getPQ7702DelegatorAddress(chainId: Hex): Hex | undefined {
  return getPQ7702DelegatorAddresses(chainId)[0];
}

/**
 * Get the supported PQ EIP-7702 DeleGator addresses on a chain, including
 * older versions.
 *
 * @param chainId - Chain ID.
 * @returns Delegator addresses, newest first.
 */
export function getPQ7702DelegatorAddresses(chainId: Hex): Hex[] {
  return (
    PQ_7702_ACCOUNT_CONFIG.delegatorAddresses[chainId.toLowerCase() as Hex] ??
    []
  );
}

/**
 * Whether an address is a supported PQ EIP-7702 DeleGator on a chain,
 * including older versions.
 *
 * @param chainId - Chain ID.
 * @param address - Delegation address.
 * @returns True if the address is a supported delegator.
 */
export function isPQ7702Delegator(chainId: Hex, address: Hex): boolean {
  return getPQ7702DelegatorAddresses(chainId).some(
    (delegator) => delegator.toLowerCase() === address.toLowerCase(),
  );
}

/**
 * Get the call data registering a post-quantum key on an upgraded EOA, sent
 * to the EOA itself in the EIP-7702 upgrade transaction.
 *
 * @param publicKey - ML-DSA-44 public key.
 * @param options - Options.
 * @param options.disableECDSA - Whether to also permanently disable the
 * EOA's ECDSA authority (EIP-7851).
 * @returns `registerPQKey(keccak256(publicKey))` or
 * `registerPQKeyAndDisableECDSA(keccak256(publicKey))` call data.
 */
export function getPQ7702RegisterKeyData(
  publicKey: Hex,
  { disableECDSA = false }: { disableECDSA?: boolean } = {},
): Hex {
  const keyHash = bytesToHex(keccak256(hexToBytes(publicKey)));

  const selector = disableECDSA
    ? REGISTER_PQ_KEY_AND_DISABLE_ECDSA_SELECTOR
    : REGISTER_PQ_KEY_SELECTOR;

  return add0x(remove0x(selector) + remove0x(keyHash));
}

/**
 * Whether call data registers a post-quantum key on an upgraded EOA.
 *
 * @param data - Call data.
 * @returns True if the data calls `registerPQKey` or
 * `registerPQKeyAndDisableECDSA`.
 */
export function isPQ7702RegisterKeyData(data?: string): boolean {
  const normalizedData = data?.toLowerCase();

  return (
    Boolean(normalizedData?.startsWith(REGISTER_PQ_KEY_SELECTOR)) ||
    isPQ7702DisableECDSAData(normalizedData)
  );
}

/**
 * Whether call data also permanently disables the EOA's ECDSA authority.
 *
 * @param data - Call data.
 * @returns True if the data calls `registerPQKeyAndDisableECDSA`.
 */
export function isPQ7702DisableECDSAData(data?: string): boolean {
  return Boolean(
    data?.toLowerCase().startsWith(REGISTER_PQ_KEY_AND_DISABLE_ECDSA_SELECTOR),
  );
}
