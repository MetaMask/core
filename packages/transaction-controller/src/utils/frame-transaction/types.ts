import type { Hex } from '@metamask/utils';

export type Frame = {
  data: Hex;
  executionGas: number;
  flags: number;
  mode: number;
  stateGas: number;
  /** Undefined resolves to the transaction sender. */
  target?: Hex;
  value: bigint;
};

export type FrameSignature = {
  /** Empty means the canonical signature hash. */
  message: Hex;
  scheme: number;
  signature: Hex;
  signer: Hex;
};

export type FrameTransaction = {
  blobVersionedHashes: Hex[];
  chainId: bigint;
  frames: Frame[];
  maxFeePerBlobGas: bigint;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  /** EIP-8250 nonce keys; [0n] selects the legacy account nonce. */
  nonceKeys: bigint[];
  nonceSeq: bigint;
  sender: Hex;
  signatures: FrameSignature[];
};

/** Call executed by the account in a SENDER frame. */
export type FrameCall = {
  data?: Hex;
  executionGas?: number;
  stateGas?: number;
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
  }) => FrameSignature[];

  /**
   * Get the frames that deploy and validate the account, placed before the
   * SENDER frames.
   *
   * @param request - Request.
   * @param request.isDeployed - Whether the account already has code.
   * @param request.publicKey - Public key of the account.
   * @returns Validation frames.
   */
  getValidationFrames: (request: {
    isDeployed: boolean;
    publicKey: Hex;
  }) => Frame[];
};
