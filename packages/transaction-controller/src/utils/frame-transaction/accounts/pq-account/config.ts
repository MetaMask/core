import type { Hex } from '@metamask/utils';

/**
 * Deployment config of the PQ account on the local devnet.
 *
 * Hardcoded for the PoC. In production these would be signed, per-chain
 * remote feature flags, like the EIP-7702 upgrade contracts.
 */
export const PQ_ACCOUNT_CONFIG = {
  /** Gas limits of the frame deploying the account through the factory. */
  deployFrameGas: { execution: 60_000, state: 500_000 },

  /** Stateless CREATE2 factory deploying PQ accounts. */
  factoryAddress: '0x00000000000000000000000000000000008141f0' as Hex,

  /** Account init code; the factory appends the 32-byte key hash. */
  initCode:
    '0x6020607f8060155f398138601f19018239015ff3fe3615607d5760015fb4607957610e9460035fb4036079575f6105208180b56008b0610520525f610974610520610540b5602038601f1901610ec039610ec0516105205f20036079575f610ec0526020610ec0610eb45f60125afa1560795760203d036079576001610ec051036079576006600ab0b35f80aa005b5f80fd5b00' as Hex,

  /** Gas limits of the VERIFY frame (mempool cap is 100k execution). */
  verifyFrameGas: { execution: 35_000, state: 0 },
};
