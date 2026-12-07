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

/** Signs a 32-byte canonical signature hash, returning the signature entry bytes. */
export type FrameSigner = (sigHash: Uint8Array) => Promise<Hex>;
