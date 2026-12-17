import {
  FrameFlags,
  FrameMode,
  SECP256K1_VERIFIER,
  getProtocolVerifierGas,
} from '@ethereumjs/tx-v10';
import type { FrameData } from '@ethereumjs/tx-v10';
import { defaultAbiCoder } from '@ethersproject/abi';
import { add0x, remove0x } from '@metamask/utils';
import type { Hex } from '@metamask/utils';

import type { FrameAccount, FrameCall, FrameProof } from '../utils/eip8141.js';
import { getPQProof, getPQProofFrameGas } from '../utils/pq-algorithm.js';
import {
  decodeRegistration,
  decodeSigners,
  encodeCall,
  getSelector,
} from './abi.js';
import {
  DETERMINISTIC_DEPLOYER,
  PQ_ACCOUNT_INIT_TEMPLATE,
  getPQScaChain,
  getPQSignerVerifier,
  getPQSignerVerifierKeyringType,
} from './config.js';
import { getDelegationTarget, getPQSignerKey } from './signers.js';
import type { PQCall } from './signers.js';

/**
 * EIP-8141 mempool cap of the validation prefix execution gas, PROOF and
 * deploy frames included, on chains not configuring their own.
 */
const DEFAULT_MAX_VERIFY_GAS = 100_000;

/**
 * Execution gas limit of the VERIFY frame calling `verifyFrame()` on a
 * post-quantum account created in the same transaction, whose deploy frame
 * gets the rest of the validation prefix gas.
 */
const DEPLOYED_VERIFY_FRAME_GAS = 50_000;

/** Execution gas limit of the VERIFY frame of an ECDSA EOA's default code. */
const ECDSA_VERIFY_FRAME_GAS = 10_000;

/**
 * EIP-8141 mempool cap of the validation prefix state gas, which the deploy
 * frame of a post-quantum account gets, on chains not configuring their own.
 */
const DEFAULT_MAX_VERIFY_STATE_GAS = 500_000;

/**
 * Selector of the set-delegate operation of the EIP-8141 default code, which
 * sets an EIP-7851 ECDSA-disabled delegation on a sender without code.
 */
const SET_DELEGATE_SELECTOR = '0xca5eb5e1';

/** Gas limits of the default code's set-delegate SENDER frame. */
const SET_DELEGATE_FRAME_GAS = { execution: 50_000, state: 200_000 };

/** Gas limits of the SENDER frame registering the first signers. */
const REGISTRATION_FRAME_GAS = { execution: 200_000, state: 800_000 };

/** Warm access charge of the verifier at PROOF frame entry. */
const PROOF_FRAME_ACCESS_GAS = 100;

/**
 * Get the frame account of an EOA delegated to the PQ Lean DeleGator whose
 * signer is a post-quantum key. A PROOF frame proves the key's claim over the
 * signature hash with the algorithm's protocol verifier, and the VERIFY frame
 * calls `verifyFrame()` on the account, which requires every signer's claim.
 *
 * @param keyringType - Type of the keyring holding the key.
 * @param chainId - Chain ID.
 * @returns Frame account.
 */
export function getPQDelegatedFrameAccount(
  keyringType: string,
  chainId: Hex,
): FrameAccount {
  return {
    getProofs: ({ publicKey, signature }) => [
      getPQProof({ keyringType, publicKey, signature }),
    ],

    getValidationFrames: () => [
      getVerifyFrame(
        getMaxVerifyGas(chainId) - getPQProofFrameGas(keyringType),
      ),
    ],
  };
}

/**
 * Get the frame account of a post-quantum account for the keys of a keyring
 * type.
 *
 * Created by the deterministic deployer from init code committing to the key,
 * which writes the key as the account's only signer and returns an ERC-1167
 * proxy to the PQ Lean DeleGator, so its address commits to the key. It then
 * validates frame transactions like delegated EOAs. Until created, a deploy
 * frame creates it.
 *
 * @param keyringType - Type of the keyring holding the key.
 * @param chainId - Chain ID.
 * @returns Frame account.
 */
export function getPQFrameAccount(
  keyringType: string,
  chainId: Hex,
): FrameAccount {
  const account = getPQDelegatedFrameAccount(keyringType, chainId);

  const deployGas =
    getMaxVerifyGas(chainId) -
    getPQProofFrameGas(keyringType) -
    DEPLOYED_VERIFY_FRAME_GAS;

  return {
    getProofs: account.getProofs,

    getValidationFrames: (request) => {
      const { isDeployed, publicKey } = request;

      if (isDeployed) {
        return account.getValidationFrames(request);
      }

      return [
        {
          data: add0x(
            '00'.repeat(32) +
              remove0x(
                getPQAccountInitCode({ chainId, keyringType, publicKey }),
              ),
          ),
          flags: FrameFlags.None,
          gasLimit: deployGas,
          mode: FrameMode.Default,
          stateGasLimit: getMaxVerifyStateGas(chainId),
          target: DETERMINISTIC_DEPLOYER,
          value: 0n,
        },
        getVerifyFrame(DEPLOYED_VERIFY_FRAME_GAS),
      ];
    },
  };
}

/**
 * Whether a transaction registers the post-quantum signer of an EOA in a
 * frame transaction, and disables its ECDSA authority: a self-call of
 * `setSignersAndMigrate` on a frame chain.
 *
 * The confirmation shows it as the EIP-7702 upgrade it requests, and
 * {@link getPQFrameRegistration} builds the frames that apply it.
 *
 * @param request - Request.
 * @param request.data - Transaction data.
 * @param request.from - Sender.
 * @param request.to - Recipient.
 * @returns True if the transaction is a frame registration.
 */
export function isPQFrameRegistration({
  data,
  from,
  to,
}: {
  data?: string;
  from: string;
  to?: string;
}): boolean {
  return (
    Boolean(to) &&
    to?.toLowerCase() === from.toLowerCase() &&
    decodeRegistration(data)?.name === 'setSignersAndMigrate'
  );
}

/**
 * Get the frames registering the post-quantum signer of an EOA and disabling
 * its ECDSA authority, from the data of {@link isPQFrameRegistration}.
 *
 * An EOA without code is approved by its default code with a secp256k1 PROOF
 * frame, whose set-delegate operation delegates it to the PQ Lean DeleGator
 * with ECDSA disabled, then `initialize` registers the signer, with its claim
 * in a PROOF frame. An EOA delegated to the DeleGator whose signer is already
 * the key is approved by `verifyFrame()` with the key's claim, then
 * `migrate` to the DeleGator runs EIP-7851 SETSELFDELEGATE.
 *
 * @param request - Request.
 * @param request.call - Run an `eth_call`.
 * @param request.chainId - Chain ID.
 * @param request.code - Code of the EOA.
 * @param request.data - Transaction data.
 * @param request.from - The EOA.
 * @returns Frame account, SENDER frame calls, and keyring type of the key.
 * @throws If the EOA is delegated to another contract or has another signer,
 * or the key is unsupported on the chain.
 */
export async function getPQFrameRegistration({
  call,
  chainId,
  code,
  data,
  from,
}: {
  call: PQCall;
  chainId: Hex;
  code?: string;
  data: string;
  from: Hex;
}): Promise<{
  account: FrameAccount;
  calls: FrameCall[];
  keyringType: string;
}> {
  const registration = decodeRegistration(data);
  const signer = registration?.signers[0];
  const chain = getPQScaChain(chainId);

  const keyringType = signer
    ? getPQSignerVerifierKeyringType(signer.verifier)
    : undefined;

  if (
    !chain ||
    !signer ||
    !keyringType ||
    !chain.keyringTypes.includes(keyringType) ||
    registration?.signers.length !== 1 ||
    data.toLowerCase() !==
      encodeCall('setSignersAndMigrate', [
        [[signer.verifier, signer.key]],
        chain.delegator,
        '0x',
      ]).toLowerCase()
  ) {
    throw new Error(`Unsupported post-quantum registration on ${chainId}`);
  }

  const hasCode = Boolean(code && code !== '0x');
  const target = getDelegationTarget(code);

  if (
    hasCode &&
    (target?.prefix !== '0xef0100' ||
      target.address.toLowerCase() !== chain.delegator.toLowerCase())
  ) {
    throw new Error('Account is delegated to another contract');
  }

  const checkKey = (publicKey: Hex): void => {
    if (getPQSignerKey(keyringType, publicKey) !== signer.key) {
      throw new Error('Registered key is not the keyring key');
    }
  };

  if (hasCode) {
    const signers = decodeSigners(
      await call({ data: encodeCall('signers'), to: from }),
    );

    if (!signers.length) {
      throw new Error('Register a post-quantum key before disabling ECDSA');
    }

    if (
      signers.length !== 1 ||
      signers[0].verifier !== signer.verifier ||
      signers[0].key !== signer.key
    ) {
      throw new Error('Account has another post-quantum signer');
    }

    const delegated = getPQDelegatedFrameAccount(keyringType, chainId);

    return {
      account: {
        ...delegated,
        getProofs: (request) => {
          if (request.signature) {
            checkKey(request.publicKey);
          }

          return delegated.getProofs(request);
        },
      },
      calls: [
        {
          data: encodeCall('migrate', [chain.delegator, '0x']),
          gasLimit: REGISTRATION_FRAME_GAS.execution,
          stateGasLimit: REGISTRATION_FRAME_GAS.state,
          to: from,
        },
      ],
      keyringType,
    };
  }

  const account: FrameAccount = {
    getProofs: ({ ecdsaSignature, publicKey, signature }) => {
      if (signature) {
        checkKey(publicKey);
      }

      return [
        getSecp256k1Proof(from, ecdsaSignature),
        getPQProof({ keyringType, publicKey, signature }),
      ];
    },

    getValidationFrames: () => [
      {
        data: '0x',
        flags: FrameFlags.ApproveExecutionAndPayment,
        gasLimit: ECDSA_VERIFY_FRAME_GAS,
        mode: FrameMode.Verify,
        stateGasLimit: 0,
        value: 0n,
      },
      {
        data: add0x(
          remove0x(SET_DELEGATE_SELECTOR) +
            remove0x(chain.delegator).toLowerCase(),
        ),
        flags: FrameFlags.AtomicBatch,
        gasLimit: SET_DELEGATE_FRAME_GAS.execution,
        mode: FrameMode.Sender,
        stateGasLimit: SET_DELEGATE_FRAME_GAS.state,
        target: from,
        value: 0n,
      },
    ],

    isECDSAProofRequired: true,
  };

  return {
    account,
    calls: [
      {
        data: encodeCall('initialize', [[[signer.verifier, signer.key]]]),
        gasLimit: REGISTRATION_FRAME_GAS.execution,
        stateGasLimit: REGISTRATION_FRAME_GAS.state,
        to: from,
      },
    ],
    keyringType,
  };
}

/**
 * Get the frame account of an EOA proving its own ECDSA key: a secp256k1
 * PROOF frame of the EOA address, and a VERIFY frame running its default
 * code, which approves the claim.
 *
 * @returns Frame account.
 */
export function getECDSAFrameAccount(): FrameAccount {
  return {
    getProofs: ({ publicKey, signature }) => [
      getSecp256k1Proof(publicKey, signature),
    ],

    getValidationFrames: () => [
      {
        data: '0x',
        flags: FrameFlags.ApproveExecutionAndPayment,
        gasLimit: ECDSA_VERIFY_FRAME_GAS,
        mode: FrameMode.Verify,
        stateGasLimit: 0,
        value: 0n,
      },
    ],
  };
}

/**
 * Get the init code creating the post-quantum account of a key.
 *
 * @param request - Request.
 * @param request.chainId - Chain ID.
 * @param request.keyringType - Type of the keyring holding the key.
 * @param request.publicKey - Public key.
 * @returns Init code.
 */
function getPQAccountInitCode({
  chainId,
  keyringType,
  publicKey,
}: {
  chainId: Hex;
  keyringType: string;
  publicKey: Hex;
}): Hex {
  const chain = getPQScaChain(chainId);

  if (!chain) {
    throw new Error(`Post-quantum accounts are not supported on ${chainId}`);
  }

  return encodePQAccountInitCode({
    delegator: chain.delegator,
    key: getPQSignerKey(keyringType, publicKey),
    verifier: getPQSignerVerifier(keyringType, chainId),
  });
}

/**
 * Encode the init code of a post-quantum account: the template followed by
 * the delegator, the verifier, the key length and the key of its first
 * signer.
 *
 * @param request - Request.
 * @param request.delegator - PQ Lean DeleGator the account proxies to.
 * @param request.key - ERC-7913 key of the signer, of 32 bytes or more.
 * @param request.verifier - ERC-7913 verifier of the signer.
 * @returns Init code.
 */
export function encodePQAccountInitCode({
  delegator,
  key,
  verifier,
}: {
  delegator: Hex;
  key: Hex;
  verifier: Hex;
}): Hex {
  return add0x(
    remove0x(PQ_ACCOUNT_INIT_TEMPLATE) +
      remove0x(
        defaultAbiCoder.encode(
          ['address', 'address', 'uint256'],
          [delegator, verifier, remove0x(key).length / 2],
        ),
      ) +
      remove0x(key).toLowerCase(),
  );
}

/**
 * Get the VERIFY frame calling `verifyFrame()` on the account.
 *
 * @param gasLimit - Execution gas limit.
 * @returns Frame.
 */
function getVerifyFrame(gasLimit: number): FrameData {
  return {
    data: getSelector('verifyFrame'),
    flags: FrameFlags.ApproveExecutionAndPayment,
    gasLimit,
    mode: FrameMode.Verify,
    stateGasLimit: 0,
    value: 0n,
  };
}

/**
 * Get the mempool cap of the frame validation prefix execution gas of a chain.
 *
 * @param chainId - Chain ID.
 * @returns Execution gas.
 */
function getMaxVerifyGas(chainId: Hex): number {
  return getPQScaChain(chainId)?.maxVerifyGas ?? DEFAULT_MAX_VERIFY_GAS;
}

/**
 * Get the mempool cap of the frame validation prefix state gas of a chain.
 *
 * @param chainId - Chain ID.
 * @returns State gas.
 */
function getMaxVerifyStateGas(chainId: Hex): number {
  return (
    getPQScaChain(chainId)?.maxVerifyStateGas ?? DEFAULT_MAX_VERIFY_STATE_GAS
  );
}

/**
 * Get the gas limit of a secp256k1 PROOF frame.
 *
 * @returns Gas limit.
 */
function getSecp256k1ProofGas(): number {
  return (
    (getProtocolVerifierGas(SECP256K1_VERIFIER) ?? 0) + PROOF_FRAME_ACCESS_GAS
  );
}

/**
 * Get the secp256k1 PROOF frame proof of an address.
 *
 * @param address - Address.
 * @param signature - 65-byte proof, or undefined before signing.
 * @returns Proof.
 */
function getSecp256k1Proof(address: Hex, signature?: Hex): FrameProof {
  return {
    gasLimit: getSecp256k1ProofGas(),
    key: address,
    proof: signature ?? 65,
    verifier: SECP256K1_VERIFIER,
  };
}
