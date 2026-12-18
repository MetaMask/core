import { ethAccountsHandler } from './eth-accounts.js';
import type { EthAccountsActions } from './eth-accounts.js';
import { personalSignHandler } from './personal-sign.js';

export const defaultMethodHandlers = {
  personal_sign: personalSignHandler,
  // TODO: Transactions
  // TODO: Signatures
  // TODO: Permissions
} as const;

export type DefaultMethodHandlers = typeof defaultMethodHandlers;

/**
 * The messenger actions required by all {@link legacyMethodHandlers}.
 */
export type LegacyApiActions = EthAccountsActions;

/**
 * Method handlers that, for legacy reasons, run before the permission
 * middleware in the EIP-1193 pipeline. They must therefore handle unpermitted
 * origins gracefully.
 */
export const legacyMethodHandlers = {
  eth_accounts: ethAccountsHandler,
} as const;

export type LegacyMethodHandlers = typeof legacyMethodHandlers;
