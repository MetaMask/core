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
    '0x539': '0x45345e00eCE66551C48fe9E965f4783F3daDC50a',
  } as Record<Hex, Hex>,

  /**
   * PQECDSAMigrator deployments, keyed by chain ID. Delegated to by upgrades
   * that also disable ECDSA: it registers the key and adopts the DeleGator's
   * code with EIP-8298 SETCODEFROM.
   */
  migratorAddresses: {
    '0x539': '0x55932D1326B58fD244b940C1179b42397f219242',
  } as Record<Hex, Hex>,

  /** Gas limits of the VERIFY frame (mempool cap is 100k execution). */
  verifyFrameGas: { execution: 60_000, state: 0 },
};
