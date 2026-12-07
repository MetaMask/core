/** EIP-8141 frame transaction type. */
export const FRAME_TRANSACTION_TYPE = 0x06;

export const FrameMode = {
  Default: 0,
  Verify: 1,
  Sender: 2,
  PostTx: 3,
} as const;

export const FrameFlags = {
  ApproveExecution: 0x2,
  ApproveExecutionAndPayment: 0x3,
  ApprovePayment: 0x1,
  AtomicBatch: 0x4,
  None: 0x0,
} as const;

export const SignatureScheme = {
  Arbitrary: 0,
  P256: 2,
  Secp256k1: 1,
} as const;

export const FrameReceiptStatus = {
  Failure: 0,
  Skipped: 2,
  Success: 1,
} as const;

/** Default gas limits for SENDER frames. */
export const SENDER_FRAME_DEFAULT_GAS = {
  execution: 100_000,
  state: 200_000,
};
