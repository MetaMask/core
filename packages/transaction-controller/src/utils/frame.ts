import { Hardfork, Mainnet, createCustomCommon } from '@ethereumjs/common-v10';
import type { Common } from '@ethereumjs/common-v10';
import {
  FrameFlags,
  FrameMode,
  FrameSignatureScheme as SignatureScheme,
  createFrame8141Tx,
} from '@ethereumjs/tx-v10';
import type {
  Frame8141Tx,
  FrameData,
  FrameSignatureData,
} from '@ethereumjs/tx-v10';
import { bytesToHex } from '@metamask/utils';
import type { Hex } from '@metamask/utils';

import type { TransactionControllerMessenger } from '../TransactionController.js';
import type { TransactionMeta } from '../types.js';
import { rpcRequest } from './provider.js';

export { FrameFlags, FrameMode, SignatureScheme };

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
 * Account implementation that frame transactions are built for.
 *
 * Owns everything specific to the account contract, such as how it is
 * deployed, how it validates transactions, and where its signature goes.
 * Building, signing, and encoding the transaction itself stays generic.
 */
export type FrameAccount = {
  /**
   * Get the signature list of the transaction.
   *
   * @param request - Request.
   * @param request.publicKey - Public key of the account.
   * @param request.signature - Signature of the canonical signature hash, or
   * `0x` before signing.
   * @returns Signature list.
   */
  getSignatures: (request: {
    publicKey: Hex;
    signature: Hex;
  }) => FrameSignatureData[];

  /**
   * Get the frames that deploy and validate the account, placed before the
   * SENDER frames.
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
 * Build an unsigned frame transaction.
 * Frames: [account validation frames..., SENDER(call)...].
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

  return createFrame8141Tx(
    {
      frames: [
        ...account.getValidationFrames({ chainId, isDeployed, publicKey }),
        ...senderFrames,
      ],
      maxFeePerBlobGas: 0n,
      maxFeePerGas: request.maxFeePerGas,
      maxPriorityFeePerGas: request.maxPriorityFeePerGas,
      nonce,
      nonceKeys: [0n],
      sender: from,
      signatures: account.getSignatures({ publicKey, signature: '0x' }),
    },
    { common: getFrameCommon(chainId) },
  );
}

/**
 * Build, sign and serialize an EIP-8141 frame transaction.
 * Keys never leave the keyring, which only signs the canonical signature hash.
 *
 * @param request - Request.
 * @param request.account - Frame account implementation of the sender.
 * @param request.messenger - Controller messenger.
 * @param request.transactionMeta - Transaction to sign.
 * @returns Raw transaction and its hash.
 */
export async function signFrameTransaction({
  account,
  messenger,
  transactionMeta,
}: {
  account: FrameAccount;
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
    'KeyringController:getFramePublicKey',
    { from },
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
    'KeyringController:signFrameTransactionHash',
    { from, hash: bytesToHex(unsigned.getHashedMessageToSign()) },
  );

  const signed = unsigned.addSignatures(
    account.getSignatures({ publicKey, signature }),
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
