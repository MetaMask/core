import { defaultAbiCoder } from '@ethersproject/abi';
import { add0x, bytesToHex, hexToBytes, remove0x } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { keccak256 } from 'ethereum-cryptography/keccak';

import { FrameFlags, FrameMode } from './frame.js';
import type { FrameAccount } from './frame.js';
import {
  getPQAlgorithmId,
  getPQKeyringType,
  getPQSignatures,
} from './pq-algorithm.js';

/**
 * Deployment config of the PQ EIP-7702 account on the local devnet.
 *
 * Hardcoded for the PoC. In production these would be signed, per-chain
 * remote feature flags, like the EIP-7702 upgrade contracts.
 */
export const PQ_7702_ACCOUNT_CONFIG = {
  /**
   * PQEIP7702StatelessDeleGator deployments, the delegation framework's
   * EIP7702StatelessDeleGator extended with post-quantum frame validation,
   * keyed by chain ID. Used for upgrades, and adopted with SETCODEFROM by
   * accounts that disable ECDSA.
   */
  delegatorAddresses: {
    '0x539': '0xCC3FB3758e089da2cE58080A427981bd4fF8d2c7',
  } as Record<Hex, Hex>,

  /**
   * PQECDSAMigrator deployments, keyed by chain ID. Delegated to by upgrades
   * that also disable ECDSA: it registers the key and adopts the DeleGator's
   * code with EIP-8298 SETCODEFROM.
   */
  migratorAddresses: {
    '0x539': '0x0960545324B1b5C1d89581adfD405a5C7b573E8f',
  } as Record<Hex, Hex>,

  /** Gas limits of the VERIFY frame (mempool cap is 100k execution). */
  verifyFrameGas: { execution: 60_000, state: 0 },
};

/** `registerPQKey(uint8,bytes,bytes)` selector. */
const REGISTER_PQ_KEY_SELECTOR = '0x4baf1965';

/**
 * `registerPQKeyAndDisableECDSA(uint8,bytes,bytes)` selector, implemented by
 * the PQECDSAMigrator.
 */
const REGISTER_PQ_KEY_AND_DISABLE_ECDSA_SELECTOR = '0x5cce31a6';

/**
 * `keccak256("PQKeyRegistration(uint256 chainId,address account,uint8 algorithm,bytes32 keyHash)")`.
 */
const PQ_KEY_REGISTRATION_TYPEHASH: Hex =
  '0x77357a85302826515b0f895044e2d8d65a71c25c035fbf5bcc6ce9f98d24e257';

/** `pqKey()` selector, returning `(uint8 algorithm, bytes32 keyHash)`. */
export const PQ_KEY_SELECTOR: Hex = '0xd8aa95b8';

/** `validateFrame()` selector, the VERIFY frame entry point. */
const VALIDATE_FRAME_SELECTOR: Hex = '0x634b01e8';

/** Post-quantum key registered on an account. */
export type PQ7702Key = {
  /** keccak256 of the public key. */
  keyHash: Hex;

  /**
   * Type of the keyring holding keys of the registered algorithm, or
   * undefined if the algorithm is unsupported.
   */
  keyringType?: string;
};

/**
 * Experimental EOA upgraded with EIP-7702 to the PQ EIP-7702 DeleGator, or
 * that adopted its code with SETCODEFROM to disable ECDSA.
 *
 * The EOA keeps its address and registers its algorithm and the keccak256
 * hash of its public key. Its VERIFY frame calls `validateFrame()` on itself,
 * which checks a single ARBITRARY signature entry holding
 * `publicKey || signature`.
 */
export const PQ_7702_ACCOUNT: FrameAccount = {
  getSignatures: getPQSignatures,

  getValidationFrames: () => [
    {
      data: VALIDATE_FRAME_SELECTOR,
      gasLimit: PQ_7702_ACCOUNT_CONFIG.verifyFrameGas.execution,
      flags: FrameFlags.ApproveExecutionAndPayment,
      mode: FrameMode.Verify,
      stateGasLimit: PQ_7702_ACCOUNT_CONFIG.verifyFrameGas.state,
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
  return PQ_7702_ACCOUNT_CONFIG.delegatorAddresses[
    chainId.toLowerCase() as Hex
  ];
}

/**
 * Get the PQ ECDSA migrator address on a chain, the authorization address of
 * upgrades that also disable ECDSA.
 *
 * @param chainId - Chain ID.
 * @returns Migrator address, if supported on the chain.
 */
export function getPQ7702MigratorAddress(chainId: Hex): Hex | undefined {
  return PQ_7702_ACCOUNT_CONFIG.migratorAddresses[chainId.toLowerCase() as Hex];
}

/**
 * Whether an address is the PQ EIP-7702 DeleGator on a chain.
 *
 * @param chainId - Chain ID.
 * @param address - Delegation address.
 * @returns True if the address is the delegator.
 */
export function isPQ7702Delegator(chainId: Hex, address: Hex): boolean {
  return (
    getPQ7702DelegatorAddress(chainId)?.toLowerCase() === address.toLowerCase()
  );
}

/**
 * Whether account code is the PQ EIP-7702 DeleGator's code, adopted with
 * SETCODEFROM by an account that disabled ECDSA.
 *
 * @param request - Request.
 * @param request.chainId - Chain ID.
 * @param request.code - Account code.
 * @param request.getCode - Get the code of an address.
 * @returns True if the account adopted the DeleGator's code.
 */
export async function isPQ7702AdoptedCode({
  chainId,
  code,
  getCode,
}: {
  chainId: Hex;
  code: Hex | undefined;
  getCode: (address: Hex) => Promise<Hex>;
}): Promise<boolean> {
  const delegatorAddress = getPQ7702DelegatorAddress(chainId);

  // Longer than an EIP-7702 delegation indicator.
  if (!delegatorAddress || !code || code.length <= 48) {
    return false;
  }

  return (await getCode(delegatorAddress)).toLowerCase() === code.toLowerCase();
}

/**
 * Get the post-quantum key registered on an account with the PQ EIP-7702
 * DeleGator's code, delegated or adopted.
 *
 * @param call - Call a view of the account, returning its result.
 * @returns Registered key, or undefined if none is registered.
 */
export async function getPQ7702Key(
  call: (data: Hex) => Promise<Hex>,
): Promise<PQ7702Key | undefined> {
  const result = remove0x((await call(PQ_KEY_SELECTOR)) ?? '0x');

  if (result.length < 128) {
    return undefined;
  }

  const keyHash = add0x(result.slice(64, 128));

  if (BigInt(keyHash) === 0n) {
    return undefined;
  }

  return {
    keyHash,
    keyringType: getPQKeyringType(Number.parseInt(result.slice(0, 64), 16)),
  };
}

/**
 * Get the hash a post-quantum key signs to prove possession when registered
 * on an upgraded EOA, as in the DeleGator's `getPQKeyRegistrationHash`.
 *
 * @param request - Request.
 * @param request.account - Account registering the key.
 * @param request.chainId - Chain ID.
 * @param request.keyringType - Type of the keyring holding the key, which
 * determines the signature algorithm.
 * @param request.publicKey - Public key.
 * @returns `keccak256(abi.encode(typehash, chainId, account, algorithm, keccak256(publicKey)))`.
 */
export function getPQ7702KeyRegistrationHash({
  account,
  chainId,
  keyringType,
  publicKey,
}: {
  account: Hex;
  chainId: Hex;
  keyringType: string;
  publicKey: Hex;
}): Hex {
  const encoded = defaultAbiCoder.encode(
    ['bytes32', 'uint256', 'address', 'uint8', 'bytes32'],
    [
      PQ_KEY_REGISTRATION_TYPEHASH,
      chainId,
      account,
      getPQAlgorithmId(keyringType),
      keccak256(hexToBytes(publicKey)),
    ],
  );

  return bytesToHex(keccak256(hexToBytes(encoded)));
}

/**
 * Get the call data registering a post-quantum key on an upgraded EOA, sent
 * to the EOA itself in the EIP-7702 upgrade transaction.
 *
 * @param publicKey - Public key.
 * @param options - Options.
 * @param options.disableECDSA - Whether to also permanently disable the
 * EOA's ECDSA authority, in which case the upgrade must delegate to the
 * migrator from {@link getPQ7702MigratorAddress}.
 * @param options.keyringType - Type of the keyring holding the key, which
 * determines the signature algorithm.
 * @param options.signature - Signature by the key of the hash from
 * {@link getPQ7702KeyRegistrationHash}, proving possession of the key.
 * @returns `registerPQKey(algorithm, publicKey, signature)` or
 * `registerPQKeyAndDisableECDSA(algorithm, publicKey, signature)` call data.
 */
export function getPQ7702RegisterKeyData(
  publicKey: Hex,
  {
    disableECDSA = false,
    keyringType,
    signature,
  }: { disableECDSA?: boolean; keyringType: string; signature: Hex },
): Hex {
  const selector = disableECDSA
    ? REGISTER_PQ_KEY_AND_DISABLE_ECDSA_SELECTOR
    : REGISTER_PQ_KEY_SELECTOR;

  const args = defaultAbiCoder.encode(
    ['uint8', 'bytes', 'bytes'],
    [getPQAlgorithmId(keyringType), publicKey, signature],
  );

  return add0x(remove0x(selector) + remove0x(args));
}

/**
 * Get the type of the keyring holding the key registered by call data.
 *
 * @param data - Call data.
 * @returns Keyring type, or undefined if the data does not register a key of
 * a supported algorithm.
 */
export function getPQ7702RegisterKeyKeyringType(
  data?: string,
): string | undefined {
  if (!data || !isPQ7702RegisterKeyData(data)) {
    return undefined;
  }

  return getPQKeyringType(Number.parseInt(remove0x(data).slice(8, 72), 16));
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
