import type { Hex } from '@metamask/utils';

/**
 * Deployment config of the PQ EIP-7702 account on the local devnet.
 *
 * Hardcoded for the PoC. In production these would be signed, per-chain
 * remote feature flags, like the EIP-7702 upgrade contracts.
 */
export const PQ_7702_ACCOUNT_CONFIG = {
  /**
   * PQEIP7702StatelessDeleGator, the delegation framework's
   * EIP7702StatelessDeleGator extended with post-quantum frame validation.
   * Keyed by chain ID.
   */
  delegatorAddresses: {
    '0x539': '0x03315D269B530Facbbfc43dB07dd673E2EB2892A',
  } as Record<Hex, Hex>,

  /** Gas limits of the VERIFY frame (mempool cap is 100k execution). */
  verifyFrameGas: { execution: 60_000, state: 0 },
};
