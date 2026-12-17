import { Hardfork, Mainnet, createCustomCommon } from '@ethereumjs/common-v10';
import type { Common } from '@ethereumjs/common-v10';
import {
  FrameFlags,
  FrameMode,
  createFrame8141Tx,
  createProofFrame,
} from '@ethereumjs/tx-v10';
import type { Frame8141Tx, FrameData } from '@ethereumjs/tx-v10';
import { add0x, bytesToHex, remove0x } from '@metamask/utils';
import type { Hex } from '@metamask/utils';

import {
  cropDelegationProofs,
  getDelegationProofFrames,
} from '../sca/index.js';
import type { TransactionControllerMessenger } from '../TransactionController.js';
import type { TransactionMeta, TransactionProof } from '../types.js';
import { rpcRequest } from './provider.js';

export { FrameFlags, FrameMode };

/**
 * State gas limit of the SENDER frame of a transaction with extra proofs,
 * such as a delegation redemption whose caveat enforcers write storage.
 */
const SENDER_FRAME_PROOFS_STATE_GAS = 500_000;

/** Default gas limits for SENDER frames. */
export const SENDER_FRAME_DEFAULT_GAS = {
  execution: 100_000,
  state: 200_000,
};

/** Call executed by the account in a SENDER frame. */
export type FrameCall = {
  data?: Hex;
  gasLimit?: number;
  stateGasLimit?: number;
  to: Hex;
  value?: bigint;
};

/**
 * Claim proven by a PROOF frame: the protocol verifier checks the proof of
 * the key over the signature hash.
 */
export type FrameProof = {
  /** Execution gas limit of the PROOF frame. */
  gasLimit: number;

  /** 32-byte claim key. */
  key: Hex;

  /** Proof, or its length for a zero-filled placeholder before signing. */
  proof: Hex | number;

  /** Protocol verifier address. */
  verifier: Hex;
};

/**
 * Account implementation that frame transactions are built for.
 *
 * Owns everything specific to the account contract, such as how it is
 * deployed, how it validates transactions, and which claims it proves.
 * Building, signing, and encoding the transaction itself stays generic.
 */
export type FrameAccount = {
  /**
   * Get the proofs of the PROOF frames, placed first.
   *
   * @param request - Request.
   * @param request.ecdsaSignature - 65-byte secp256k1 proof by the sender of
   * the signature hash, if {@link FrameAccount.isECDSAProofRequired}, or
   * undefined before signing.
   * @param request.publicKey - Public key of the account.
   * @param request.signature - Signature of the signature hash, or undefined
   * before signing for placeholders of the same length.
   * @returns Proofs.
   */
  getProofs: (request: {
    ecdsaSignature?: Hex;
    publicKey: Hex;
    signature?: Hex;
  }) => FrameProof[];

  /**
   * Get the frames that deploy and validate the account, placed after the
   * PROOF frames and before the SENDER frames.
   *
   * @param request - Request.
   * @param request.chainId - Chain ID of the transaction.
   * @param request.isDeployed - Whether the account already has code.
   * @param request.publicKey - Public key of the account.
   * @returns Validation frames.
   */
  getValidationFrames: (request: {
    chainId: Hex;
    isDeployed: boolean;
    publicKey: Hex;
  }) => FrameData[];

  /**
   * Whether the sender's secp256k1 key also proves its claim over the
   * signature hash, such as to register its first post-quantum key.
   */
  isECDSAProofRequired?: boolean;
};

export type BuildFrameTransactionRequest = {
  account: FrameAccount;
  calls: FrameCall[];
  chainId: Hex;
  extraProofs?: TransactionProof[];
  from: Hex;
  isDeployed: boolean;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  nonce: bigint;
  publicKey: Hex;
};

/**
 * Build an unsigned frame transaction, with placeholder proofs.
 * Frames: [PROOF..., extra PROOF..., account validation frames...,
 * SENDER(call)...].
 * Its max fee is `maxFeePerGas` times its max gas.
 *
 * @param request - Build request.
 * @returns Unsigned frame transaction.
 */
export function buildFrameTransaction(
  request: BuildFrameTransactionRequest,
): Frame8141Tx {
  const {
    account,
    calls,
    chainId,
    extraProofs = [],
    from,
    isDeployed,
    nonce,
    publicKey,
  } = request;

  const senderFrames: FrameData[] = calls.map((call, index) => ({
    data: call.data ?? '0x',
    flags: index < calls.length - 1 ? FrameFlags.AtomicBatch : FrameFlags.None,
    gasLimit: call.gasLimit ?? SENDER_FRAME_DEFAULT_GAS.execution,
    mode: FrameMode.Sender,
    stateGasLimit: call.stateGasLimit ?? SENDER_FRAME_DEFAULT_GAS.state,
    target: call.to,
    value: call.value ?? 0n,
  }));

  const proofFrames = account
    .getProofs({ publicKey })
    .map(({ gasLimit, key, proof, verifier }) =>
      createProofFrame({ gasLimit, key, proof, verifier }),
    );

  const extraProofFrames = extraProofs.map(
    ({ key, message, proof, verifier }) =>
      // eslint-disable-next-line id-denylist
      createProofFrame({ key, msg: message, proof, verifier }),
  );

  const frames = [
    ...proofFrames,
    ...extraProofFrames,
    ...account.getValidationFrames({ chainId, isDeployed, publicKey }),
    ...senderFrames,
  ];

  const create = (maxFee: bigint): Frame8141Tx =>
    createFrame8141Tx(
      {
        frames,
        maxFee,
        maxPriorityFeePerGas: request.maxPriorityFeePerGas,
        nonce,
        nonceKeys: [],
        sender: from,
      },
      { common: getFrameCommon(chainId) },
    );

  return create(request.maxFeePerGas * create(0n).getMaxGas());
}

/**
 * Build, sign and serialize an EIP-8141 frame transaction.
 * Keys never leave the keyring, which only signs the signature hash, over
 * placeholder proofs of the final length.
 *
 * @param request - Request.
 * @param request.account - Frame account implementation of the sender.
 * @param request.calls - SENDER frame calls. Defaults to the transaction's
 * call.
 * @param request.keyringType - Type of the keyring holding the key, or
 * undefined to sign with the sender's own ECDSA key.
 * @param request.messenger - Controller messenger.
 * @param request.transactionMeta - Transaction to sign.
 * @returns Raw transaction and its hash.
 */
export async function signFrameTransaction({
  account,
  calls,
  keyringType,
  messenger,
  transactionMeta,
}: {
  account: FrameAccount;
  calls?: FrameCall[];
  keyringType?: string;
  messenger: TransactionControllerMessenger;
  transactionMeta: TransactionMeta;
}): Promise<{ hash: Hex; rawTx: Hex }> {
  const { chainId, networkClientId, txParams } = transactionMeta;
  const from = txParams.from as Hex;

  const code = (await rpcRequest({
    messenger,
    networkClientId,
    method: 'eth_getCode',
    params: [from, 'latest'],
  })) as string;

  const maxFeePerGas = BigInt(txParams.maxFeePerGas ?? txParams.gasPrice ?? 0);

  const publicKey = keyringType
    ? await messenger.call('KeyringController:getSigningPublicKey', {
        from,
        keyringType,
      })
    : from;

  const delegationProofs = cropDelegationProofs({
    chainId,
    data: txParams.data,
    to: txParams.to,
  });

  const extraProofs = delegationProofs
    ? getDelegationProofFrames(delegationProofs.proofs)
    : [];

  // The estimate covers the call's execution and state gas, so it bounds both
  // limits of a SENDER frame making a call heavier than the defaults allow,
  // such as a deployment.
  const estimatedGas = txParams.gas ? Number(txParams.gas) : 0;

  const unsigned = buildFrameTransaction({
    account,
    calls: calls ?? [
      {
        data: (extraProofs.length ? delegationProofs?.data : txParams.data) as
          | Hex
          | undefined,
        gasLimit:
          extraProofs.length ||
          estimatedGas > SENDER_FRAME_DEFAULT_GAS.execution
            ? estimatedGas || undefined
            : undefined,
        stateGasLimit: extraProofs.length
          ? SENDER_FRAME_PROOFS_STATE_GAS
          : getSenderFrameStateGas(estimatedGas),
        to: txParams.to as Hex,
        value: BigInt(txParams.value ?? 0),
      },
    ],
    chainId,
    extraProofs,
    from,
    isDeployed: Boolean(code && code !== '0x'),
    maxFeePerGas,
    maxPriorityFeePerGas: BigInt(txParams.maxPriorityFeePerGas ?? maxFeePerGas),
    nonce: BigInt(txParams.nonce ?? 0),
    publicKey,
  });

  const hash = bytesToHex(unsigned.sigHash());

  const signature = keyringType
    ? await messenger.call('KeyringController:signHash', {
        from,
        hash,
        keyringType,
      })
    : toECDSAProof(
        (await messenger.call('KeyringController:signMessage', {
          data: hash,
          from,
        })) as Hex,
      );

  const ecdsaSignature = account.isECDSAProofRequired
    ? toECDSAProof(
        (await messenger.call('KeyringController:signMessage', {
          data: hash,
          from,
        })) as Hex,
      )
    : undefined;

  const signed = unsigned.withProofs([
    ...account
      .getProofs({ ecdsaSignature, publicKey, signature })
      .map(({ proof }) => proof as Hex),
    ...extraProofs.map(({ proof }) => proof),
  ]);

  return {
    hash: bytesToHex(signed.hash()),
    rawTx: bytesToHex(signed.serialize()),
  };
}

/**
 * Convert a `r || s || v` ECDSA signature of the keyring to the
 * `v || r || s` proof of the secp256k1 verifier, with a `v` of 0 or 1.
 *
 * @param signature - Signature.
 * @returns Proof.
 */
function toECDSAProof(signature: Hex): Hex {
  const raw = remove0x(signature);
  const recoveryParam = parseInt(raw.slice(128, 130), 16);
  const recovery = recoveryParam >= 27 ? recoveryParam - 27 : recoveryParam;

  return add0x(recovery.toString(16).padStart(2, '0') + raw.slice(0, 128));
}

/**
 * Create an `@ethereumjs/common` v10 instance with EIP-8141 activated.
 *
 * @param chainId - Chain ID.
 * @returns The common configuration.
 */
function getFrameCommon(chainId: Hex): Common {
  return createCustomCommon(
    { chainId: parseInt(chainId, 16), defaultHardfork: Hardfork.Prague },
    Mainnet,
    { eips: [7702, 8141], hardfork: Hardfork.Prague },
  );
}

/**
 * Get the state gas limit of a SENDER frame making a call.
 *
 * @param estimatedGas - Gas estimate of the call, or 0 if unknown.
 * @returns State gas limit, or undefined for the default.
 */
function getSenderFrameStateGas(estimatedGas: number): number | undefined {
  return estimatedGas > SENDER_FRAME_DEFAULT_GAS.state
    ? estimatedGas
    : undefined;
}
