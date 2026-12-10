import { defaultAbiCoder } from '@ethersproject/abi';
import { add0x, bytesToHex, hexToBytes, remove0x } from '@metamask/utils';
import type { Hex } from '@metamask/utils';
import { keccak256 } from 'ethereum-cryptography/keccak';

import { FrameFlags, FrameMode } from './frame.js';
import type { FrameAccount } from './frame.js';
import {
  getPQ7702Account,
  getPQ7702AuthenticatorAddress,
  getPQ7702KeystoreAddress,
} from './pq-7702-account.js';

/**
 * Deployment config of the PQ account on the local devnet.
 *
 * Hardcoded for the PoC. In production these would be signed, per-chain
 * remote feature flags, like the EIP-7702 upgrade contracts.
 */
export const PQ_ACCOUNT_CONFIG = {
  /**
   * Account code, an ERC-1167 proxy to the PQ EIP-7702 DeleGator. Must match
   * the code the PQ keyrings derive account addresses from.
   */
  code: '0x363d3d373d3d3d363d73f270a40e88cc774d18ecfce416621e37c4cbfb1d5af43d82803e903d91602b57fd5bf3' as Hex,

  /**
   * Execution gas limits of the VERIFY frame, keyed by keyring type. The
   * deploy frame gets the rest of the mempool validation cap.
   */
  verifyFrameGas: {
    'ML-DSA-44 Keyring': 32_000,
    'leanSPHINCS Keyring': 120_000,
    'SLH-DSA-SHA2-128s Keyring': 60_000,
  } as Record<string, number>,

  /** State gas limit of the deploy frame. */
  deployFrameStateGas: 500_000,

  /** `createAccount` user salt. */
  userSalt: `0x${'00'.repeat(32)}`,
};

/** Mempool cap of the validation prefix execution gas, with signatures. */
const MAX_VERIFY_GAS = 200_000;

/** Execution gas charged per ARBITRARY signature entry. */
const SIGNATURE_GAS = 100;

/**
 * Keystore `createAccount(bytes32,bytes,(bytes32,address,uint16,bytes)[])`
 * selector.
 */
const CREATE_ACCOUNT_SELECTOR = '0x28ecd68b';

/**
 * Get the experimental post-quantum account for the keys of a keyring type.
 *
 * Created by the canonical EIP-8130 Keystore's `createAccount`, with the key
 * as its only actor, an unrestricted admin with the algorithm's
 * authenticator, so its address commits to the key. Its code is a proxy to
 * the PQ EIP-7702 DeleGator, so it validates frame transactions like
 * upgraded EOAs, authenticating its key with the Keystore. Until created, a
 * deploy frame creates it.
 *
 * @param keyringType - Type of the keyring holding the key, which determines
 * the authenticator.
 * @returns Frame account.
 */
export function getPQAccount(keyringType: string): FrameAccount {
  const account = getPQ7702Account(keyringType);
  const verifyGas = PQ_ACCOUNT_CONFIG.verifyFrameGas[keyringType];

  return {
    getSignatures: account.getSignatures,

    getValidationFrames: ({ chainId, isDeployed, publicKey }) => {
      const [verifyFrame] = account.getValidationFrames({
        chainId,
        isDeployed,
        publicKey,
      });

      const keystore = getPQ7702KeystoreAddress(chainId);

      if (!keystore) {
        throw new Error(`EIP-8130 Keystore is not supported on ${chainId}`);
      }

      return [
        ...(isDeployed
          ? []
          : [
              {
                data: getCreateAccountData(publicKey, keyringType),
                gasLimit: MAX_VERIFY_GAS - SIGNATURE_GAS - verifyGas,
                flags: FrameFlags.None,
                mode: FrameMode.Default,
                stateGasLimit: PQ_ACCOUNT_CONFIG.deployFrameStateGas,
                target: keystore,
                value: 0n,
              },
            ]),
        { ...verifyFrame, gasLimit: verifyGas },
      ];
    },
  };
}

/**
 * Get the Keystore `createAccount` call data creating the account of a key.
 *
 * @param publicKey - Public key, whose keccak256 hash is the actor ID.
 * @param keyringType - Type of the keyring holding the key.
 * @returns Call data.
 */
function getCreateAccountData(publicKey: Hex, keyringType: string): Hex {
  const args = defaultAbiCoder.encode(
    ['bytes32', 'bytes', 'tuple(bytes32,address,uint16,bytes)[]'],
    [
      PQ_ACCOUNT_CONFIG.userSalt,
      PQ_ACCOUNT_CONFIG.code,
      [
        [
          bytesToHex(keccak256(hexToBytes(publicKey))),
          getPQ7702AuthenticatorAddress(keyringType),
          0,
          '0x',
        ],
      ],
    ],
  );

  return add0x(remove0x(CREATE_ACCOUNT_SELECTOR) + remove0x(args));
}
