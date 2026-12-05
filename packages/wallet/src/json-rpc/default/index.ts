import { personalSignHandler } from './personal-sign.js';

export const defaultMethodHandlers = {
  personal_sign: personalSignHandler,
  // TODO: Transactions
  // TODO: Signatures
  // TODO: Permissions
  // TODO: Extendability
} as const;

export type DefaultMethodHandlers = typeof defaultMethodHandlers;
