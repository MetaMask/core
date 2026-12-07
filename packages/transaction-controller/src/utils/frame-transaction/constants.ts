import type { Hex } from '@metamask/utils';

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

/** Keyring type managing post-quantum (ML-DSA-44) frame accounts. */
export const PQ_KEYRING_TYPE = 'PQ Keyring';

/** Experimental stateless PQ account factory predeployed on the local devnet. */
export const PQ_ACCOUNT_FACTORY_ADDRESS: Hex =
  '0x00000000000000000000000000000000008141f0';

/** PQAccount init code; the factory appends the 32-byte key hash. */
export const PQ_ACCOUNT_INIT_CODE: Hex =
  '0x6020607f8060155f398138601f19018239015ff3fe3615607d5760015fb4607957610e9460035fb4036079575f6105208180b56008b0610520525f610974610520610540b5602038601f1901610ec039610ec0516105205f20036079575f610ec0526020610ec0610eb45f60125afa1560795760203d036079576001610ec051036079576006600ab0b35f80aa005b5f80fd5b00';

/** Gas budgets for the PQ account validation prefix (mempool cap is 100k execution). */
export const PQ_DEPLOY_FRAME_GAS = { execution: 60_000, state: 500_000 };
export const PQ_VERIFY_FRAME_GAS = { execution: 35_000, state: 0 };
export const PQ_SENDER_FRAME_DEFAULT_GAS = {
  execution: 100_000,
  state: 200_000,
};

/** VERIFY frame data must be non-empty so the account takes the verify path. */
export const PQ_VERIFY_FRAME_DATA: Hex = '0x01';
