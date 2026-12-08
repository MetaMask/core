import type { Hex } from '@metamask/utils';

/**
 * Deployment config of the PQ EIP-7702 account on the local devnet.
 *
 * Hardcoded for the PoC. In production these would be signed, per-chain
 * remote feature flags, like the EIP-7702 upgrade contracts.
 */
export const PQ_7702_ACCOUNT_CONFIG = {
  /**
   * PQEIP7702StatelessDeleGator deployments, the delegation framework's
   * EIP7702StatelessDeleGator extended with post-quantum frame validation,
   * keyed by chain ID. Used for upgrades, and adopted with SETCODEFROM by
   * accounts that disable ECDSA.
   */
  delegatorAddresses: {
    '0x539': '0xCC3FB3758e089da2cE58080A427981bd4fF8d2c7',
  } as Record<Hex, Hex>,

  /**
   * PQECDSAMigrator deployments, keyed by chain ID. Delegated to by upgrades
   * that also disable ECDSA: it registers the key and adopts the DeleGator's
   * code with EIP-8298 SETCODEFROM.
   */
  migratorAddresses: {
    '0x539': '0x0960545324B1b5C1d89581adfD405a5C7b573E8f',
  } as Record<Hex, Hex>,

  /** Gas limits of the VERIFY frame (mempool cap is 100k execution). */
  verifyFrameGas: { execution: 60_000, state: 0 },
};
