import { describe, expect, it } from 'vitest';

import { MockKeyring } from '../tests/mocks/mockKeyring.js';
import type { KeyringEntry } from './KeyringController.js';
import { getKeyringLogFields } from './logger.js';
import type { KeyringLogContext } from './logger.js';

describe('getKeyringLogFields', () => {
  it('returns no fields without a context', () => {
    expect(getKeyringLogFields()).toBeUndefined();
  });

  it('returns no fields until an entry is assigned', () => {
    expect(getKeyringLogFields({ kind: 'v2' })).toBeUndefined();
  });

  it.each(['v1', 'v2', 'commit'] as const)(
    'selects only safe identity fields for %s access',
    (kind) => {
      const entry: KeyringEntry = {
        keyring: new MockKeyring({ secret: 'not-for-logs' }),
        metadata: { id: 'keyring-id', name: 'not-for-logs' },
      };
      const context: KeyringLogContext = { kind, entry };
      const fields = getKeyringLogFields(context);
      const expected = {
        keyring: { type: 'Mock Keyring', id: 'keyring-id', kind },
      };

      expect(fields).toStrictEqual(expected);
      expect(JSON.parse(JSON.stringify(fields))).toStrictEqual(expected);

      entry.metadata.id = 'changed';
      entry.keyring.type = 'Changed Keyring';
      expect(fields).toStrictEqual(expected);
      expect(getKeyringLogFields(context)).toStrictEqual({
        keyring: { type: 'Changed Keyring', id: 'changed', kind },
      });
    },
  );
});
