import { ethAccountsHandler } from './eth-accounts.js';

/**
 * Method handlers that, for legacy reasons, run before the permission
 * middleware in the EIP-1193 pipeline. They must therefore handle unpermitted
 * origins gracefully.
 */
export const legacyMethodHandlers = {
  eth_accounts: ethAccountsHandler,
} as const;

export type LegacyMethodHandlers = typeof legacyMethodHandlers;
