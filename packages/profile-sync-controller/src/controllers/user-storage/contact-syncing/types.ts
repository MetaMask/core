import type { Hex } from '@metamask/byte-utils';
import type { TraceCallback } from '@metamask/controller-utils';

import type { UserStorageControllerMessenger } from '../UserStorageController.js';
import type { UserStorageController } from '../UserStorageController.js';
import type {
  USER_STORAGE_VERSION_KEY,
  USER_STORAGE_VERSION,
} from './constants.js';

export type UserStorageContactEntry = {
  /**
   * The Version 'v' of the User Storage.
   * NOTE - will allow us to support upgrade/downgrades in the future
   */
  [USER_STORAGE_VERSION_KEY]: typeof USER_STORAGE_VERSION;
  /** the address 'a' of the contact */
  a: string;
  /** the name 'n' of the contact */
  n: string;
  /** the chainId 'c' of the contact */
  c: Hex;
  /** the memo 'm' of the contact (optional) */
  m?: string;
  /** the addressType 't' of the contact (optional) */
  t?: string;
  /** the isEns flag 'e' of the contact (optional) */
  e?: boolean;
  /** the lastUpdatedAt timestamp 'lu' of the contact */
  lu?: number;
  /** the deletedAt timestamp 'dt' of the contact (optional) */
  dt?: number;
};

/**
 * Options for contact syncing operations
 */
export type ContactSyncingOptions = {
  getUserStorageControllerInstance: () => UserStorageController;
  getMessenger: () => UserStorageControllerMessenger;
  trace?: TraceCallback;
};
