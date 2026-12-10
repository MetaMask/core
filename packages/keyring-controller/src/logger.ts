import { createProjectLogger, createModuleLogger } from '@metamask/utils';

import type { KeyringEntry } from './KeyringController.js';

export const projectLogger = createProjectLogger('keyring-controller');
export const lockLogger = createModuleLogger(projectLogger, 'locks');

/** Internal context for timing logs. Never log this object directly. */
export type KeyringLogContext = {
  kind: 'v1' | 'v2' | 'commit';
  entry?: KeyringEntry;
};

/**
 * Select safe identity fields for lock and atomic operation logs.
 *
 * @param context - The operation's access path and resolved entry, if available.
 * @returns Safe log fields, or nothing if setup has not resolved an entry.
 */
export function getKeyringLogFields(context?: KeyringLogContext):
  | {
      keyring: { type: string; id: string; kind: KeyringLogContext['kind'] };
    }
  | undefined {
  return context?.entry
    ? {
        keyring: {
          type: context.entry.keyring.type,
          id: context.entry.metadata.id,
          kind: context.kind,
        },
      }
    : undefined;
}
