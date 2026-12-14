import { Hardfork, Mainnet, createCustomCommon } from '@ethereumjs/common-v10';
import type { Common } from '@ethereumjs/common-v10';
import {
  FrameFlags,
  FrameMode,
  createFrame8141Tx,
  createProofFrame,
} from '@ethereumjs/tx-v10';
import type { Frame8141Tx, FrameData } from '@ethereumjs/tx-v10';
import { bytesToHex } from '@metamask/utils';
import type { Hex } from '@metamask/utils';

import type { TransactionControllerMessenger } from '../TransactionController.js';
import type { TransactionMeta } from '../types.js';
import { rpcRequest } from './provider.js';

export { FrameFlags, FrameMode };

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
   * @param request.publicKey - Public key of the account.
   * @param request.signature - Signature of the signature hash, or undefined
   * before signing for placeholders of the same length.
   * @returns Proofs.
   */
  getProofs: (request: { publicKey: Hex; signature?: Hex }) => FrameProof[];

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
};

export type BuildFrameTransactionRequest = {
  account: FrameAccount;
  calls: FrameCall[];
  chainId: Hex;
  from: Hex;
  isDeployed: boolean;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  nonce: bigint;
  publicKey: Hex;
};

/**
 * Build an unsigned frame transaction, with placeholder proofs.
 * Frames: [PROOF..., account validation frames..., SENDER(call)...].
 * Its max fee is `maxFeePerGas` times its max gas.
 *
 * @param request - Build request.
 * @returns Unsigned frame transaction.
 */
export function buildFrameTransaction(
  request: BuildFrameTransactionRequest,
): Frame8141Tx {
  const { account, calls, chainId, from, isDeployed, nonce, publicKey } =
    request;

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

  const frames = [
    ...proofFrames,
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
 * @param request.keyringType - Type of the keyring holding the key.
 * @param request.messenger - Controller messenger.
 * @param request.transactionMeta - Transaction to sign.
 * @returns Raw transaction and its hash.
 */
export async function signFrameTransaction({
  account,
  keyringType,
  messenger,
  transactionMeta,
}: {
  account: FrameAccount;
  keyringType: string;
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

  const publicKey = await messenger.call(
    'KeyringController:getSigningPublicKey',
    { from, keyringType },
  );

  const unsigned = buildFrameTransaction({
    account,
    calls: [
      {
        data: txParams.data as Hex | undefined,
        to: txParams.to as Hex,
        value: BigInt(txParams.value ?? 0),
      },
    ],
    chainId,
    from,
    isDeployed: Boolean(code && code !== '0x'),
    maxFeePerGas,
    maxPriorityFeePerGas: BigInt(txParams.maxPriorityFeePerGas ?? maxFeePerGas),
    nonce: BigInt(txParams.nonce ?? 0),
    publicKey,
  });

  const signature = await messenger.call(
    'KeyringController:signTransactionHash',
    { from, hash: bytesToHex(unsigned.sigHash()), keyringType },
  );

  const signed = unsigned.withProofs(
    account
      .getProofs({ publicKey, signature })
      .map(({ proof }) => proof as Hex),
  );

  return {
    hash: bytesToHex(signed.hash()),
    rawTx: bytesToHex(signed.serialize()),
  };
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
