import { ChompApiError } from '@metamask/chomp-api-service';
import { MoneyAccountUpgradeStepError } from '@metamask/money-account-upgrade-controller';
import { describe, it, expect } from 'vitest';

import {
  MIGRATING_IDENTITY,
  MFA_IDENTITY,
  SFA_IDENTITY,
} from '../tests/helpers.js';
import {
  BindingMigrationIncompleteError,
  BindingMigrationRefusedError,
} from './binding-migration.js';
import {
  buildLifecycleChangedEvent,
  isKeptInHistory,
  summarizeError,
} from './diagnostics.js';
import type { MoneyAccountLifecycleLogEvent } from './diagnostics.js';
import {
  MoneyAccountLifecycleError,
  MoneyAccountLifecycleErrorCode,
} from './errors.js';

describe('summarizeError', () => {
  it('keeps the name and message of an error', () => {
    expect(summarizeError(new TypeError('Something broke'))).toStrictEqual({
      name: 'TypeError',
      message: 'Something broke',
      code: null,
      httpStatus: null,
      step: null,
    });
  });

  it('keeps the code and HTTP status of a CHOMP error', () => {
    expect(
      summarizeError(new ChompApiError(409, 'Conflict', 'MIGRATION_CONFLICT')),
    ).toStrictEqual({
      name: 'ChompApiError',
      message: 'Conflict',
      code: 'MIGRATION_CONFLICT',
      httpStatus: 409,
      step: null,
    });
  });

  it('keeps the code of a lifecycle error', () => {
    expect(
      summarizeError(
        new MoneyAccountLifecycleError(
          MoneyAccountLifecycleErrorCode.NotMigratable,
          'Not migratable',
        ),
      ),
    ).toMatchObject({
      name: 'MoneyAccountLifecycleError',
      code: 'NOT_MIGRATABLE',
    });
  });

  it('keeps the step of a failed upgrade', () => {
    const error = Object.assign(new Error('Upgrade failed'), {
      name: 'MoneyAccountUpgradeStepError',
      step: 'sign-delegation',
    });

    expect(summarizeError(error)).toMatchObject({
      name: 'MoneyAccountUpgradeStepError',
      step: 'sign-delegation',
    });
  });

  it('takes the code and HTTP status of a failed upgrade step from its cause', () => {
    const error = new MoneyAccountUpgradeStepError(
      'associate-address',
      new ChompApiError(
        409,
        'Open withdrawals',
        'PREDECESSOR_HAS_OPEN_WITHDRAWALS',
      ),
    );

    expect(summarizeError(error)).toStrictEqual({
      name: 'MoneyAccountUpgradeStepError',
      message:
        'Money Account upgrade failed at step "associate-address": Open withdrawals',
      code: 'PREDECESSOR_HAS_OPEN_WITHDRAWALS',
      httpStatus: 409,
      step: 'associate-address',
    });
  });

  it('prefers the code and HTTP status of the error to those of its cause', () => {
    const error = Object.assign(new ChompApiError(500, 'Failed', 'OUTER'), {
      cause: new ChompApiError(409, 'Conflict', 'INNER'),
    });

    expect(summarizeError(error)).toMatchObject({
      code: 'OUTER',
      httpStatus: 500,
    });
  });

  it('leaves out the reasons of binding migrations that did not complete', () => {
    const error = new BindingMigrationIncompleteError('afterLink', [
      {
        migratorId: 'vba',
        result: { status: 'pending', reason: 'Waiting for jdoe@example.com' },
      },
      {
        migratorId: 'card',
        result: { status: 'blocked', reason: 'Card 4111 frozen' },
      },
    ]);

    expect(summarizeError(error)).toStrictEqual({
      name: 'BindingMigrationIncompleteError',
      message:
        "Binding migrations did not complete in the 'afterLink' phase: vba (pending), card (blocked)",
      code: 'BINDING_MIGRATION_INCOMPLETE',
      httpStatus: null,
      step: null,
    });
  });

  it('leaves out the reasons binding migrators refused a migration', () => {
    const error = new BindingMigrationRefusedError([
      { migratorId: 'vba', reason: 'Open deposit for jdoe@example.com' },
      { migratorId: 'card', reason: 'Card 4111 frozen' },
    ]);

    expect(summarizeError(error)).toMatchObject({
      name: 'BindingMigrationRefusedError',
      message: 'Binding migrators refused the migration: vba, card',
      code: 'BINDING_MIGRATION_REFUSED',
    });
  });

  it.each([
    ['an object without a prototype', Object.create(null)],
    [
      'an object whose toString throws',
      {
        toString: (): string => {
          throw new Error('No string');
        },
      },
    ],
    [
      'an error whose message is not a string',
      Object.assign(new Error(), { message: Object.create(null) }),
    ],
  ])('summarises %s without throwing', (_description, value) => {
    expect(summarizeError(value)).toStrictEqual({
      name: 'Error',
      message: 'The error could not be summarized',
      code: null,
      httpStatus: null,
      step: null,
    });
  });

  it('ignores a code, HTTP status or step of the wrong type', () => {
    const error = Object.assign(new Error('Odd'), {
      code: 42,
      httpStatus: '500',
      step: {},
    });

    expect(summarizeError(error)).toMatchObject({
      code: null,
      httpStatus: null,
      step: null,
    });
  });

  it('summarises a value that is not an error', () => {
    expect(summarizeError('Chomp is down')).toStrictEqual({
      name: 'Error',
      message: 'Chomp is down',
      code: null,
      httpStatus: null,
      step: null,
    });
  });

  it('redacts addresses and longer hex values from the message', () => {
    const address = '0x00000000000000000000000000000000000000Aa';
    const hash = `0x${'ab'.repeat(32)}`;

    expect(
      summarizeError(new Error(`Account ${address} signed ${hash} at 0x8f`))
        .message,
    ).toBe('Account 0x[redacted] signed 0x[redacted] at 0x8f');
  });

  it('truncates a long message', () => {
    const { message } = summarizeError(new Error('a'.repeat(1000)));

    expect(message).toBe(`${'a'.repeat(300)}…`);
  });

  it('keeps a message of exactly the maximum length whole', () => {
    expect(summarizeError(new Error('a'.repeat(300))).message).toBe(
      'a'.repeat(300),
    );
  });

  it('redacts an address before truncating, so no part of one is kept', () => {
    const address = '0x00000000000000000000000000000000000000Aa';
    const { message } = summarizeError(
      new Error(`${'a'.repeat(280)}${address}`),
    );

    expect(message).toBe(`${'a'.repeat(280)}0x[redacted]`);
  });
});

describe('buildLifecycleChangedEvent', () => {
  it('describes the first lifecycle recorded for a money account', () => {
    expect(
      buildLifecycleChangedEvent(undefined, { type: 'notInIdentity' }),
    ).toStrictEqual({
      type: 'lifecycleChanged',
      from: null,
      to: 'notInIdentity',
      identityStatus: null,
      migration: null,
    });
  });

  it('describes a change between lifecycles', () => {
    expect(
      buildLifecycleChangedEvent(
        { type: 'sfa', identity: SFA_IDENTITY },
        { type: 'mfa', identity: MFA_IDENTITY },
      ),
    ).toStrictEqual({
      type: 'lifecycleChanged',
      from: 'sfa',
      to: 'mfa',
      identityStatus: 'DONE',
      migration: null,
    });
  });

  it('describes the progress of a migration without its addresses', () => {
    const event = buildLifecycleChangedEvent(
      { type: 'sfa', identity: SFA_IDENTITY },
      {
        type: 'migrating',
        identity: {
          ...MIGRATING_IDENTITY,
          migration: {
            ...MIGRATING_IDENTITY.migration,
            transfer: { requestId: 'transfer-request-id', status: 'PENDING' },
            premiumTransfer: {
              requestId: 'premium-request-id',
              status: 'COMPLETED',
            },
          },
        },
      },
    );

    expect(event).toStrictEqual({
      type: 'lifecycleChanged',
      from: 'sfa',
      to: 'migrating',
      identityStatus: 'MIGRATING',
      migration: {
        steps: MIGRATING_IDENTITY.migration.steps,
        transferStatus: 'PENDING',
        premiumTransferStatus: 'COMPLETED',
      },
    });
    expect(JSON.stringify(event)).not.toMatch(/0x|request-id/u);
  });
});

describe('isKeptInHistory', () => {
  it.each([
    'upgradeSkipped',
    'upgradeStarted',
    'upgradeSucceeded',
    'upgradeFailed',
    'migrationStageStarted',
  ] satisfies MoneyAccountLifecycleLogEvent['type'][])(
    'keeps %s out of the history',
    (type) => {
      expect(isKeptInHistory({ type } as never)).toBe(false);
    },
  );

  it.each([
    'identitiesFetchSucceeding',
    'identitiesFetchFailing',
    'addressLookupFailed',
    'lifecycleChanged',
    'registrationStatusChanged',
    'mpcMoneyAccountSetAsDefault',
    'migrationStarted',
    'fundsTransferRetried',
    'migrationSucceeded',
    'migrationUnfinished',
    'migrationFailed',
    'stateCleared',
    'unexpectedError',
  ] satisfies MoneyAccountLifecycleLogEvent['type'][])(
    'keeps %s in the history',
    (type) => {
      expect(isKeptInHistory({ type } as never)).toBe(true);
    },
  );
});
