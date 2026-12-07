import type { Hex } from '@metamask/utils';

import {
  FrameFlags,
  FrameMode,
  SENDER_FRAME_DEFAULT_GAS,
} from './constants.js';
import type {
  Frame,
  FrameAccount,
  FrameCall,
  FrameTransaction,
} from './types.js';

export type BuildFrameTransactionRequest = {
  account: FrameAccount;
  calls: FrameCall[];
  chainId: bigint;
  from: Hex;
  isDeployed: boolean;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  nonce: bigint;
  publicKey: Hex;
};

/**
 * Build an unsigned frame transaction.
 * Frames: [account validation frames..., SENDER(call)...].
 *
 * @param request - Build request.
 * @returns Unsigned frame transaction.
 */
export function buildFrameTransaction(
  request: BuildFrameTransactionRequest,
): FrameTransaction {
  const { account, calls, chainId, from, isDeployed, nonce, publicKey } =
    request;

  const senderFrames: Frame[] = calls.map((call) => ({
    data: call.data ?? '0x',
    executionGas: call.executionGas ?? SENDER_FRAME_DEFAULT_GAS.execution,
    flags: calls.length > 1 ? FrameFlags.AtomicBatch : FrameFlags.None,
    mode: FrameMode.Sender,
    stateGas: call.stateGas ?? SENDER_FRAME_DEFAULT_GAS.state,
    target: call.to,
    value: call.value ?? 0n,
  }));

  return {
    blobVersionedHashes: [],
    chainId,
    frames: [
      ...account.getValidationFrames({ isDeployed, publicKey }),
      ...senderFrames,
    ],
    maxFeePerBlobGas: 0n,
    maxFeePerGas: request.maxFeePerGas,
    maxPriorityFeePerGas: request.maxPriorityFeePerGas,
    nonceKeys: [0n],
    nonceSeq: nonce,
    sender: from,
    signatures: account.getSignatures({ publicKey, signature: '0x' }),
  };
}
