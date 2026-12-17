import { toHex } from '@metamask/controller-utils';
import type { Hex } from '@metamask/utils';

import { PQTransactionType, getPQTransactionType } from '../utils/pq-chain.js';
import {
  decodeRegistration,
  encodeBatch,
  encodeCall,
  getSetSignersHash,
} from './abi.js';
import type { PQSigner } from './abi.js';
import {
  getPQScaChain,
  getPQSignerVerifier,
  getPQSignerVerifierKeyringType,
} from './config.js';
import {
  getDelegationTarget,
  getPQSignerKey,
  getPQSignerSignature,
} from './signers.js';

/**
 * Gas limit shown for a frame registration, which cannot be estimated outside
 * a frame transaction. Its frames have their own limits.
 */
const FRAME_REGISTRATION_GAS = 1_000_000;

/** Registration of a post-quantum key, sent by the EIP-7702 upgrade. */
export type PQRegistration = {
  /** Call data. */
  data: Hex;

  /**
   * Gas limit, if it cannot be estimated, as for registrations applied by
   * frames.
   */
  gas?: Hex;

  /** Recipient, the account itself. */
  to: Hex;
};

/**
 * Get the registration of an EOA's post-quantum key as the only signer of the
 * PQ Lean DeleGator, sent by its EIP-7702 upgrade transaction.
 *
 * With ECDSA kept, it is a self-call of `setSigners4337` with the key's
 * proof of possession of the `SetSigners` message. Disabling ECDSA on Base
 * chains batches it with `disableECDSA`, which sets the flag the node reads,
 * in a self-call of `execute`. On frame chains it is a self-call of
 * `setSignersAndMigrate` to the DeleGator itself, which the wallet applies
 * with frames instead, running EIP-7851 SETSELFDELEGATE.
 *
 * @param request - Request.
 * @param request.account - The EOA.
 * @param request.chainId - Chain ID.
 * @param request.code - Code of the EOA.
 * @param request.disableECDSA - Whether to disable the EOA's ECDSA authority.
 * @param request.keyringType - Type of the keyring holding the key.
 * @param request.publicKey - Public key.
 * @param request.signHash - Sign a hash with the key.
 * @returns Registration.
 * @throws If unsupported on the chain or for the account.
 */
export async function getPQRegistration({
  account,
  chainId,
  code,
  disableECDSA,
  keyringType,
  publicKey,
  signHash,
}: {
  account: Hex;
  chainId: Hex;
  code?: string;
  disableECDSA: boolean;
  keyringType: string;
  publicKey: Hex;
  signHash: (hash: Hex) => Promise<Hex>;
}): Promise<PQRegistration> {
  const chain = getPQScaChain(chainId);

  if (!chain) {
    throw new Error(`Post-quantum upgrades are not supported on ${chainId}`);
  }

  const target = getDelegationTarget(code);

  if (
    code &&
    code !== '0x' &&
    target?.address.toLowerCase() !== chain.delegator.toLowerCase()
  ) {
    throw new Error('Account is delegated to another contract');
  }

  const signer: PQSigner = {
    key: getPQSignerKey(keyringType, publicKey),
    verifier: getPQSignerVerifier(keyringType, chainId),
  };

  const signers = [[signer.verifier, signer.key]];
  const isFrameChain =
    getPQTransactionType(chainId) === PQTransactionType.EIP8141;

  if (disableECDSA && isFrameChain) {
    return {
      data: encodeCall('setSignersAndMigrate', [
        signers,
        chain.delegator,
        '0x',
      ]),
      gas: toHex(FRAME_REGISTRATION_GAS) as Hex,
      to: account,
    };
  }

  const signature = await signHash(
    getSetSignersHash({ account, chainId, signers: [signer] }),
  );

  const registration = encodeCall('setSigners4337', [
    signers,
    [getPQSignerSignature({ keyringType, publicKey, signature })],
  ]);

  return {
    data: disableECDSA
      ? encodeBatch([
          { data: registration, to: account },
          { data: encodeCall('disableECDSA'), to: account },
        ])
      : registration,
    to: account,
  };
}

/**
 * Get the post-quantum key registration of call data from
 * {@link getPQRegistration}.
 *
 * @param data - Call data.
 * @returns Type of the keyring holding the key, and whether the registration
 * disables ECDSA, or undefined if the data is not a registration of a
 * supported key.
 */
export function getPQRegistrationInfo(
  data?: string,
): { disableECDSA: boolean; keyringType: string } | undefined {
  const registration = decodeRegistration(data);
  const verifier = registration?.signers[0]?.verifier;
  const keyringType = verifier
    ? getPQSignerVerifierKeyringType(verifier)
    : undefined;

  if (!registration || !keyringType || registration.name === 'initialize') {
    return undefined;
  }

  return { disableECDSA: registration.disableECDSA, keyringType };
}
