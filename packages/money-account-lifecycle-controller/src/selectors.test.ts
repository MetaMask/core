import type { Hex } from '@metamask/byte-utils';
import type {
  DerivedIdentity,
  DerivedIdentityMigration,
} from '@metamask/chomp-api-service';
import type {
  BindingMigrationPhase,
  BindingMigrationResult,
  BindingMigratorStatus,
} from '@metamask/money-account-utils';
import { describe, expect, it } from 'vitest';

import type { MoneyAccountLifecycle } from './get-money-account-lifecycle.js';
import { getDefaultMoneyAccountLifecycleControllerState } from './money-account-lifecycle-controller.js';
import type { MoneyAccountLifecycleControllerState } from './money-account-lifecycle-controller.js';
import { moneyAccountLifecycleControllerSelectors } from './selectors.js';

const {
  selectHasUnfinishedBindingMigrations,
  selectBlockedBindingMigrations,
  selectSkippedBindingMigrations,
} = moneyAccountLifecycleControllerSelectors;

const PREVIOUS_ADDRESS: Hex = '0x00000000000000000000000000000000000000aa';
const CURRENT_ADDRESS: Hex = '0x00000000000000000000000000000000000000dd';

const MIGRATION: DerivedIdentityMigration = {
  from: PREVIOUS_ADDRESS,
  to: CURRENT_ADDRESS,
  steps: [],
  transfer: null,
  premiumTransfer: null,
};

const MIGRATING_IDENTITY: DerivedIdentity = {
  currentAddress: PREVIOUS_ADDRESS,
  previousAddresses: [],
  status: 'MIGRATING',
  migration: MIGRATION,
};

const MIGRATING: MoneyAccountLifecycle = {
  type: 'migrating',
  identity: MIGRATING_IDENTITY,
};

const TRANSFERRING: MoneyAccountLifecycle = {
  type: 'migrating',
  identity: {
    ...MIGRATING_IDENTITY,
    migration: {
      ...MIGRATION,
      transfer: { requestId: 'request-id', status: 'PENDING' },
    },
  },
};

const MIGRATED: MoneyAccountLifecycle = {
  type: 'mfa',
  identity: {
    currentAddress: CURRENT_ADDRESS,
    previousAddresses: [PREVIOUS_ADDRESS],
    status: 'DONE',
    migration: null,
  },
};

const BLOCKED_RESULT: BindingMigrationResult = {
  status: 'blocked',
  reason: 'Needs a fix',
};

function buildState(
  lifecycle: MoneyAccountLifecycle,
  migrators: [
    BindingMigrationPhase,
    BindingMigratorStatus['status'],
    BindingMigrationResult?,
  ][],
): MoneyAccountLifecycleControllerState {
  return {
    ...getDefaultMoneyAccountLifecycleControllerState(),
    moneyAccountLifecycles: { [PREVIOUS_ADDRESS]: lifecycle },
    bindingMigrations: {
      migrationId: '0x01',
      previousAddress: PREVIOUS_ADDRESS,
      currentAddress: CURRENT_ADDRESS,
      migrators: Object.fromEntries(
        migrators.map(([phase, status, lastResult = null], index) => [
          `migrator-${index}`,
          { phase, status, details: null, lastResult, lastError: null },
        ]),
      ),
    },
  };
}

describe('moneyAccountLifecycleControllerSelectors', () => {
  describe('selectHasUnfinishedBindingMigrations', () => {
    it('is false when no binding migration is recorded', () => {
      expect(
        selectHasUnfinishedBindingMigrations(
          getDefaultMoneyAccountLifecycleControllerState(),
        ),
      ).toBe(false);
    });

    it.each(['pending', 'unknown'] as const)(
      'is true when a migrator that can still run is %s',
      (status) => {
        expect(
          selectHasUnfinishedBindingMigrations(
            buildState(MIGRATING, [
              ['afterLink', 'completed'],
              ['beforeFundsTransfer', status],
            ]),
          ),
        ).toBe(true);
      },
    );

    it.each(['completed', 'not_required', 'blocked'] as const)(
      'is false when every migrator is %s',
      (status) => {
        expect(
          selectHasUnfinishedBindingMigrations(
            buildState(MIGRATED, [['afterDone', status]]),
          ),
        ).toBe(false);
      },
    );

    it.each<
      [string, [BindingMigrationPhase, BindingMigratorStatus['status']][]]
    >([
      [
        'every migrator has finished',
        [
          ['afterLink', 'completed'],
          ['beforeFundsTransfer', 'not_required'],
        ],
      ],
      [
        'only an afterDone migrator is blocked',
        [
          ['afterLink', 'completed'],
          ['afterDone', 'blocked'],
        ],
      ],
    ])(
      'is true before the funds transfer starts when %s, as startMigration still has to start it',
      (_description, migrators) => {
        expect(
          selectHasUnfinishedBindingMigrations(
            buildState(MIGRATING, migrators),
          ),
        ).toBe(true);
      },
    );

    it.each<[string, BindingMigratorStatus['status']]>([
      ['a later phase', 'unknown'],
      ['the same phase', 'pending'],
    ])(
      'is false when a blocked migrator holds back an unfinished migrator in %s, as startMigration stops at the blocked phase',
      (_description, status) => {
        expect(
          selectHasUnfinishedBindingMigrations(
            buildState(MIGRATING, [
              ['afterLink', 'blocked'],
              ['afterLink', status],
              ['afterDone', status],
            ]),
          ),
        ).toBe(false);
      },
    );

    it.each(['pending', 'unknown'] as const)(
      'is false when the last run of a migrator that is now %s was blocked, as only reconcile reads what it needs fresh',
      (status) => {
        expect(
          selectHasUnfinishedBindingMigrations(
            buildState(MIGRATING, [
              ['afterLink', status, BLOCKED_RESULT],
              ['afterDone', 'pending'],
            ]),
          ),
        ).toBe(false);
      },
    );

    it.each(['completed', 'not_required'] as const)(
      'ignores a blocked last run once the migrator is %s',
      (status) => {
        expect(
          selectHasUnfinishedBindingMigrations(
            buildState(MIGRATING, [
              ['afterLink', status, BLOCKED_RESULT],
              ['afterDone', 'pending'],
            ]),
          ),
        ).toBe(true);
      },
    );

    it('is true when an unfinished migrator comes before a blocked phase', () => {
      expect(
        selectHasUnfinishedBindingMigrations(
          buildState(MIGRATING, [
            ['beforeFundsTransfer', 'blocked'],
            ['afterLink', 'unknown'],
          ]),
        ),
      ).toBe(true);
    });

    it.each([
      ['the funds transfer has started', TRANSFERRING],
      ['the money account has migrated', MIGRATED],
    ])(
      'ignores afterLink and beforeFundsTransfer migrators once %s',
      (_description, lifecycle) => {
        const state = buildState(lifecycle, [
          ['afterLink', 'unknown'],
          ['beforeFundsTransfer', 'pending'],
        ]);

        expect(selectHasUnfinishedBindingMigrations(state)).toBe(false);
      },
    );

    it.each<[BindingMigratorStatus['status'], 'transfer' | 'premiumTransfer']>([
      ['pending', 'transfer'],
      ['unknown', 'transfer'],
      ['pending', 'premiumTransfer'],
    ])(
      'ignores a %s afterDone migrator while the %s is in progress, as startMigration could only wait for it',
      (status, transferKey) => {
        const lifecycle: MoneyAccountLifecycle = {
          type: 'migrating',
          identity: {
            ...MIGRATING_IDENTITY,
            migration: {
              ...MIGRATION,
              [transferKey]: { requestId: 'request-id', status: 'PENDING' },
            },
          },
        };

        expect(
          selectHasUnfinishedBindingMigrations(
            buildState(lifecycle, [['afterDone', status]]),
          ),
        ).toBe(false);
      },
    );

    it.each([
      ['before the funds transfer starts', MIGRATING],
      ['once the money account has migrated', MIGRATED],
    ])(
      'counts an unfinished afterDone migrator %s',
      (_description, lifecycle) => {
        expect(
          selectHasUnfinishedBindingMigrations(
            buildState(lifecycle, [
              ['afterLink', 'completed'],
              ['afterDone', 'pending'],
            ]),
          ),
        ).toBe(true);
      },
    );
  });

  describe('selectBlockedBindingMigrations', () => {
    it('is empty when no binding migration is recorded', () => {
      expect(
        selectBlockedBindingMigrations(
          getDefaultMoneyAccountLifecycleControllerState(),
        ),
      ).toStrictEqual([]);
    });

    it('lists the ids of blocked migrators, whatever their phase', () => {
      expect(
        selectBlockedBindingMigrations(
          buildState(MIGRATED, [
            ['afterLink', 'blocked'],
            ['afterDone', 'pending'],
            ['afterDone', 'blocked'],
          ]),
        ),
      ).toStrictEqual(['migrator-0', 'migrator-2']);
    });

    it('lists the ids of pending or unknown migrators whose last run was blocked', () => {
      expect(
        selectBlockedBindingMigrations(
          buildState(MIGRATING, [
            ['afterLink', 'pending', BLOCKED_RESULT],
            ['afterLink', 'unknown', BLOCKED_RESULT],
            ['afterLink', 'completed', BLOCKED_RESULT],
            ['afterLink', 'not_required', BLOCKED_RESULT],
            ['afterLink', 'pending', { status: 'pending', reason: 'Retry' }],
          ]),
        ),
      ).toStrictEqual(['migrator-0', 'migrator-1']);
    });

    it('returns the same array while the binding migrations are unchanged', () => {
      const state = buildState(MIGRATED, [['afterDone', 'blocked']]);

      expect(selectBlockedBindingMigrations(state)).toBe(
        selectBlockedBindingMigrations({ ...state }),
      );
    });
  });

  describe('selectSkippedBindingMigrations', () => {
    it('is empty when no binding migration is recorded', () => {
      expect(
        selectSkippedBindingMigrations(
          getDefaultMoneyAccountLifecycleControllerState(),
        ),
      ).toStrictEqual([]);
    });

    it('is empty while every phase can still run', () => {
      expect(
        selectSkippedBindingMigrations(
          buildState(MIGRATING, [
            ['afterLink', 'unknown'],
            ['beforeFundsTransfer', 'pending'],
          ]),
        ),
      ).toStrictEqual([]);
    });

    it.each([
      ['the funds transfer has started', TRANSFERRING],
      ['the money account has migrated', MIGRATED],
    ])(
      'lists the pending and unknown migrators of passed phases once %s',
      (_description, lifecycle) => {
        expect(
          selectSkippedBindingMigrations(
            buildState(lifecycle, [
              ['afterLink', 'unknown'],
              ['afterLink', 'completed'],
              ['beforeFundsTransfer', 'pending'],
              ['beforeFundsTransfer', 'not_required'],
              ['beforeFundsTransfer', 'blocked'],
              ['afterDone', 'unknown'],
            ]),
          ),
        ).toStrictEqual(['migrator-0', 'migrator-2']);
      },
    );

    it('leaves out a migrator of a passed phase whose last run was blocked, as it is listed as blocked', () => {
      expect(
        selectSkippedBindingMigrations(
          buildState(MIGRATED, [
            ['afterLink', 'pending', BLOCKED_RESULT],
            ['afterLink', 'pending'],
          ]),
        ),
      ).toStrictEqual(['migrator-1']);
    });

    it('returns the same array while the state is unchanged', () => {
      const state = buildState(MIGRATED, [['afterLink', 'unknown']]);

      expect(selectSkippedBindingMigrations(state)).toBe(
        selectSkippedBindingMigrations({ ...state }),
      );
    });
  });
});
