import type { AnalyticsTrackingEvent } from '@metamask/analytics-controller';
import { bigIntToHex, bytesToHex, stringToBytes } from '@metamask/byte-utils';
import { EncAccountDataType } from '@metamask/toprf-secure-backup';
import type { FetchedSecretDataItem } from '@metamask/toprf-secure-backup';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import type { Mock } from 'vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createFetchedSecretDataItem,
  createSecretMetadataFromMock,
  ImportedPrivateKey1,
  ImportedPrivateKey2,
  ImportedSRP1,
  PrimarySRP2,
  PrivateKey1,
  SRP1,
  SRP2,
} from '../../tests/__fixtures__/secret-metadata.js';
import {
  PrimarySrpRepairEventStatus,
  PrimarySrpRepairFailureReason,
  PrimarySrpRepairFailureStage,
  PrimarySrpRepairPrimaryWrite,
  PrimarySrpRepairType,
  SecretType,
  SeedlessIdentityMismatchEventName,
  SeedlessIdentityMismatchReason,
  SeedlessIdentityMismatchSource,
  SeedlessIdentityUserIdSalt,
  SeedlessOnboardingControllerErrorMessage,
  SeedlessPrimarySrpMismatchEventName,
  SeedlessPrimarySrpMissingEventName,
  SeedlessPrimarySrpRepairEventName,
} from '../constants.js';
import { serializeControlRecord } from '../envelope/envelope-keys.js';
import type { ControlRecord } from '../envelope/envelope-keys.js';
import type { IncompleteMetadataBackupEventProperties } from './analytics.js';
import {
  getIncompleteMetadataBackupEventProperties,
  trackIdentityMismatchEvent,
  trackIncompleteMetadataBackupEvents,
  trackPrimarySrpRepairEvent,
} from './analytics.js';
import { SeedlessOnboardingError } from './errors.js';
import { parseSecretMetadata } from './secret-data-utils.js';

const { logMock } = vi.hoisted(() => ({ logMock: vi.fn() }));

vi.mock('../logger.js', () => ({
  projectLogger: {},
  createModuleLogger: (): Mock => logMock,
}));

function expectTrackedEvent(
  trackEvent: Mock,
  {
    name,
    properties,
  }: {
    name: string;
    properties: IncompleteMetadataBackupEventProperties;
  },
): void {
  expect(trackEvent).toHaveBeenCalledTimes(1);
  expect(trackEvent).toHaveBeenCalledWith({
    name,
    properties,
    sensitiveProperties: {},
    saveDataRecording: false,
    hasProperties: true,
  });
}

describe('trackIncompleteMetadataBackupEvents', () => {
  beforeEach(() => {
    logMock.mockClear();
  });

  it('does not track an event when there is no repair plan', async () => {
    const trackEvent = vi.fn();

    await trackIncompleteMetadataBackupEvents({
      plan: undefined,
      trackEvent,
    });

    expect(trackEvent).not.toHaveBeenCalled();
    expect(logMock).not.toHaveBeenCalled();
  });

  it('ignores EnvelopeControl items mixed into the fetched items', async () => {
    const controlRecord: ControlRecord = {
      v: 1,
      seq: 1,
      passwordNamespace: {
        verifier: 'verifier',
        verifierId: 'user',
        authSk: bigIntToHex(1n),
        keyIndex: 1,
      },
      migratedAt: 1,
    };
    const controlItem = {
      data: serializeControlRecord(controlRecord),
      version: 'v2',
      dataType: EncAccountDataType.EnvelopeControl,
    } as FetchedSecretDataItem;
    const trackEvent = vi.fn();

    await trackIncompleteMetadataBackupEvents({
      plan: {
        repairType: PrimarySrpRepairType.Mismatch,
        secretMetadata: parseSecretMetadata([
          createFetchedSecretDataItem(PrivateKey1),
          controlItem,
          createFetchedSecretDataItem(SRP1),
          createFetchedSecretDataItem(SRP2),
        ]),
        metadataSchemaVersion: 'v1',
        localPrimarySRP: stringToBytes('actual primary srp'),
      },
      trackEvent,
    });

    expectTrackedEvent(trackEvent, {
      name: SeedlessPrimarySrpMismatchEventName,
      properties: {
        metadata_schema_version: 'v1',
        number_of_imported_wallets: 1,
        number_of_imported_accounts: 1,
      },
    });
    expect(logMock).not.toHaveBeenCalled();
  });

  it.each([
    {
      description: 'an empty response',
      secretDataItems: [],
      properties: {
        metadata_schema_version: 'none' as const,
        number_of_imported_wallets: 0,
        number_of_imported_accounts: 0,
      },
    },
    {
      description: 'metadata containing only imported SRPs',
      secretDataItems: [createFetchedSecretDataItem(ImportedSRP1)],
      properties: {
        metadata_schema_version: 'v2' as const,
        number_of_imported_wallets: 1,
        number_of_imported_accounts: 0,
      },
    },
    {
      description: 'metadata containing only private keys',
      secretDataItems: [createFetchedSecretDataItem(PrivateKey1)],
      properties: {
        metadata_schema_version: 'v1' as const,
        number_of_imported_wallets: 0,
        number_of_imported_accounts: 1,
      },
    },
  ])(
    'tracks a missing-primary event for $description',
    async ({ secretDataItems, properties }) => {
      const trackEvent = vi.fn();

      await trackIncompleteMetadataBackupEvents({
        plan: {
          repairType: PrimarySrpRepairType.Missing,
          secretMetadata: parseSecretMetadata(secretDataItems),
          metadataSchemaVersion: properties.metadata_schema_version,
          localPrimarySRP: stringToBytes(SRP1.data),
        },
        trackEvent,
      });

      expectTrackedEvent(trackEvent, {
        name: SeedlessPrimarySrpMissingEventName,
        properties,
      });
      expect(logMock).not.toHaveBeenCalled();
    },
  );

  it.each([
    {
      description: 'legacy metadata',
      secretDataItems: [
        createFetchedSecretDataItem(PrivateKey1),
        createFetchedSecretDataItem(SRP1),
        createFetchedSecretDataItem(SRP2),
      ],
      properties: {
        metadata_schema_version: 'v1' as const,
        number_of_imported_wallets: 1,
        number_of_imported_accounts: 1,
      },
    },
    {
      description: 'an explicitly tagged V2 primary',
      secretDataItems: [
        createFetchedSecretDataItem(ImportedSRP1),
        createFetchedSecretDataItem(PrimarySRP2),
      ],
      properties: {
        metadata_schema_version: 'v2' as const,
        number_of_imported_wallets: 1,
        number_of_imported_accounts: 0,
      },
    },
  ])(
    'tracks a mismatch event for $description',
    async ({ secretDataItems, properties }) => {
      const trackEvent = vi.fn();

      await trackIncompleteMetadataBackupEvents({
        plan: {
          repairType: PrimarySrpRepairType.Mismatch,
          secretMetadata: parseSecretMetadata(secretDataItems),
          metadataSchemaVersion: properties.metadata_schema_version,
          localPrimarySRP: stringToBytes(SRP1.data),
        },
        trackEvent,
      });

      expectTrackedEvent(trackEvent, {
        name: SeedlessPrimarySrpMismatchEventName,
        properties,
      });
      expect(logMock).not.toHaveBeenCalled();
    },
  );

  it('does not propagate analytics tracking failures', async () => {
    const trackError = new Error('analytics unavailable');
    const trackEvent = vi.fn().mockRejectedValue(trackError);

    await trackIncompleteMetadataBackupEvents({
      plan: {
        repairType: PrimarySrpRepairType.Mismatch,
        secretMetadata: [],
        metadataSchemaVersion: 'none',
        localPrimarySRP: stringToBytes(SRP1.data),
      },
      trackEvent,
    });

    expectTrackedEvent(trackEvent, {
      name: SeedlessPrimarySrpMismatchEventName,
      properties: {
        metadata_schema_version: 'none',
        number_of_imported_wallets: 0,
        number_of_imported_accounts: 0,
      },
    });
    expect(logMock).toHaveBeenCalledWith(
      'Error tracking incomplete metadata backup event',
      trackError,
    );
  });
});

describe('getIncompleteMetadataBackupEventProperties', () => {
  it('excludes the oldest legacy mnemonic from the imported wallet count', () => {
    const secretMetadata = parseSecretMetadata([
      createFetchedSecretDataItem(PrivateKey1),
      createFetchedSecretDataItem(SRP2),
      createFetchedSecretDataItem(SRP1),
    ]);

    expect(
      getIncompleteMetadataBackupEventProperties(secretMetadata),
    ).toStrictEqual({
      metadata_schema_version: 'v1',
      number_of_imported_wallets: 1,
      number_of_imported_accounts: 1,
    });
  });

  it('counts v2 imported SRPs and private keys without the tagged primary', () => {
    const secretMetadata = parseSecretMetadata([
      createFetchedSecretDataItem(ImportedPrivateKey1),
      createFetchedSecretDataItem(ImportedSRP1),
      createFetchedSecretDataItem(PrimarySRP2),
    ]);

    expect(
      getIncompleteMetadataBackupEventProperties(secretMetadata),
    ).toStrictEqual({
      metadata_schema_version: 'v2',
      number_of_imported_wallets: 1,
      number_of_imported_accounts: 1,
    });
  });

  it('counts every mnemonic when none can be the primary secret', () => {
    const secretMetadata = parseSecretMetadata([
      createFetchedSecretDataItem(ImportedSRP1),
      createFetchedSecretDataItem(ImportedPrivateKey2),
    ]);

    expect(
      getIncompleteMetadataBackupEventProperties(secretMetadata),
    ).toStrictEqual({
      metadata_schema_version: 'v2',
      number_of_imported_wallets: 1,
      number_of_imported_accounts: 1,
    });
  });

  it('reports v1 when stored schema versions are mixed', () => {
    const secretMetadata = parseSecretMetadata([
      createFetchedSecretDataItem(SRP1),
      createFetchedSecretDataItem(ImportedPrivateKey2),
    ]);

    expect(
      getIncompleteMetadataBackupEventProperties(secretMetadata),
    ).toStrictEqual({
      metadata_schema_version: 'mixed',
      number_of_imported_wallets: 0,
      number_of_imported_accounts: 1,
    });
  });

  it('does not count a secret that is neither a mnemonic nor a private key', () => {
    // Technically, this should never happen, TOPRF client sdk should filter this before reaching to controller.
    // But just in case, we should handle it gracefully.
    const unknownSecret = createSecretMetadataFromMock({
      data: 'password backup',
      timestamp: 100,
      type: 'PWD_BACKUP' as SecretType,
      storageVersion: 'v1',
    });

    expect(
      getIncompleteMetadataBackupEventProperties([unknownSecret]),
    ).toStrictEqual({
      metadata_schema_version: 'v1',
      number_of_imported_wallets: 0,
      number_of_imported_accounts: 0,
    });
  });

  it('returns zero counts for an empty backup', () => {
    expect(getIncompleteMetadataBackupEventProperties([])).toStrictEqual({
      metadata_schema_version: 'none',
      number_of_imported_wallets: 0,
      number_of_imported_accounts: 0,
    });
  });
});

function hashUserId(userId: string): string {
  return bytesToHex(
    hmac(
      sha256,
      stringToBytes(SeedlessIdentityUserIdSalt),
      stringToBytes(userId),
    ),
  );
}

describe('trackPrimarySrpRepairEvent', () => {
  beforeEach(() => {
    logMock.mockClear();
  });

  it('tracks the started status with the backup summary', async () => {
    const trackEvent = vi.fn();
    const secretMetadata = parseSecretMetadata([
      createFetchedSecretDataItem(PrivateKey1),
      createFetchedSecretDataItem(SRP2),
      createFetchedSecretDataItem(SRP1),
    ]);

    await trackPrimarySrpRepairEvent({
      status: PrimarySrpRepairEventStatus.Started,
      plan: {
        repairType: PrimarySrpRepairType.Mismatch,
        secretMetadata,
        metadataSchemaVersion: 'v1',
        localPrimarySRP: stringToBytes(SRP1.data),
      },
      trackEvent,
    });

    expect(trackEvent).toHaveBeenCalledWith({
      name: SeedlessPrimarySrpRepairEventName,
      properties: {
        status: 'started',
        repair_type: 'mismatch',
        metadata_schema_version: 'v1',
        number_of_imported_wallets: 1,
        number_of_imported_accounts: 1,
      },
      sensitiveProperties: {},
      saveDataRecording: false,
      hasProperties: true,
    });
  });

  it('tracks the succeeded status with the write and retag count', async () => {
    const trackEvent = vi.fn();

    await trackPrimarySrpRepairEvent({
      status: PrimarySrpRepairEventStatus.Succeeded,
      plan: {
        repairType: PrimarySrpRepairType.Missing,
        secretMetadata: [],
        metadataSchemaVersion: 'none',
        localPrimarySRP: stringToBytes(SRP1.data),
      },
      result: {
        primaryWrite: PrimarySrpRepairPrimaryWrite.Add,
        numberOfRetaggedItems: 0,
      },
      trackEvent,
    });

    expect(trackEvent).toHaveBeenCalledWith({
      name: SeedlessPrimarySrpRepairEventName,
      properties: {
        status: 'succeeded',
        repair_type: 'missing',
        primary_write: 'add',
        number_of_retagged_items: 0,
      },
      sensitiveProperties: {},
      saveDataRecording: false,
      hasProperties: true,
    });
  });

  it('tracks the failed status with the stage and reason', async () => {
    const trackEvent = vi.fn();

    await trackPrimarySrpRepairEvent({
      status: PrimarySrpRepairEventStatus.Failed,
      plan: {
        repairType: PrimarySrpRepairType.Mismatch,
        secretMetadata: [],
        metadataSchemaVersion: 'v2',
        localPrimarySRP: stringToBytes(SRP1.data),
      },
      result: {
        failureStage: PrimarySrpRepairFailureStage.Primary,
        failureReason: PrimarySrpRepairFailureReason.WriteFailed,
        numberOfRetaggedItems: 3,
      },
      trackEvent,
    });

    expect(trackEvent).toHaveBeenCalledWith({
      name: SeedlessPrimarySrpRepairEventName,
      properties: {
        status: 'failed',
        failure_stage: 'primary',
        failure_reason: 'write_failed',
        repair_type: 'mismatch',
        number_of_retagged_items: 3,
      },
      sensitiveProperties: {},
      saveDataRecording: false,
      hasProperties: true,
    });
  });

  it('tracks the failed status without a repair type when the plan failed', async () => {
    const trackEvent = vi.fn();

    await trackPrimarySrpRepairEvent({
      status: PrimarySrpRepairEventStatus.Failed,
      result: {
        failureStage: PrimarySrpRepairFailureStage.Plan,
        failureReason: PrimarySrpRepairFailureReason.BackupUnreadable,
      },
      trackEvent,
    });

    const [event] = trackEvent.mock.calls[0] as [
      { properties: Record<string, unknown> },
    ];
    expect(event.properties).toStrictEqual({
      status: 'failed',
      failure_stage: 'plan',
      failure_reason: 'backup_unreadable',
    });
  });

  it('does not propagate analytics tracking failures', async () => {
    const trackError = new Error('analytics unavailable');

    await trackPrimarySrpRepairEvent({
      status: PrimarySrpRepairEventStatus.Failed,
      result: {
        failureStage: PrimarySrpRepairFailureStage.Retag,
        failureReason: PrimarySrpRepairFailureReason.Unknown,
      },
      trackEvent: vi.fn().mockRejectedValue(trackError),
    });

    expect(logMock).toHaveBeenCalledWith(
      'Error tracking primary SRP repair event',
      trackError,
    );
  });
});

describe('trackIdentityMismatchEvent', () => {
  beforeEach(() => {
    logMock.mockClear();
  });

  it('tracks the source and reason', () => {
    const trackEvent = vi.fn();
    const error = new SeedlessOnboardingError(
      SeedlessOnboardingControllerErrorMessage.IdentityMismatch,
      { details: SeedlessIdentityMismatchReason.UserIdMismatch },
    );

    trackIdentityMismatchEvent({
      source: SeedlessIdentityMismatchSource.TokenRefresh,
      error,
      trackEvent,
    });

    expect(trackEvent).toHaveBeenCalledWith({
      name: SeedlessIdentityMismatchEventName,
      properties: {
        source: SeedlessIdentityMismatchSource.TokenRefresh,
        reason: SeedlessIdentityMismatchReason.UserIdMismatch,
        expected_user_id: 'NONE',
        actual_user_id: 'NONE',
        metadata_schema_version: 'v1',
      },
      sensitiveProperties: {},
      saveDataRecording: false,
      hasProperties: true,
    });
  });

  it('does not track other errors', () => {
    const trackEvent = vi.fn();

    trackIdentityMismatchEvent({
      source: SeedlessIdentityMismatchSource.ToprfAuthenticate,
      error: new Error('other'),
      trackEvent,
    });

    expect(trackEvent).not.toHaveBeenCalled();
  });

  it('includes salted hashes of the user ids', () => {
    const trackEvent = vi.fn<(event: AnalyticsTrackingEvent) => void>();
    const expectedUserId = 'user-1';
    const actualUserId = 'other-user';

    trackIdentityMismatchEvent({
      source: SeedlessIdentityMismatchSource.ToprfAuthenticate,
      error: new SeedlessOnboardingError(
        SeedlessOnboardingControllerErrorMessage.IdentityMismatch,
        { details: SeedlessIdentityMismatchReason.UserIdMismatch },
      ),
      trackEvent,
      expectedUserId,
      actualUserId,
    });

    const properties = trackEvent.mock.calls[0]?.[0].properties;
    expect(properties).toStrictEqual({
      source: SeedlessIdentityMismatchSource.ToprfAuthenticate,
      reason: SeedlessIdentityMismatchReason.UserIdMismatch,
      expected_user_id: hashUserId(expectedUserId),
      actual_user_id: hashUserId(actualUserId),
      metadata_schema_version: 'v1',
    });
    expect(JSON.stringify(properties)).not.toContain(expectedUserId);
    expect(JSON.stringify(properties)).not.toContain(actualUserId);
  });

  it('reports NONE when a user id is missing', () => {
    const trackEvent = vi.fn<(event: AnalyticsTrackingEvent) => void>();

    trackIdentityMismatchEvent({
      source: SeedlessIdentityMismatchSource.TokenRefresh,
      error: new SeedlessOnboardingError(
        SeedlessOnboardingControllerErrorMessage.IdentityMismatch,
        { details: SeedlessIdentityMismatchReason.MissingIdToken },
      ),
      trackEvent,
      expectedUserId: 'user-1',
      actualUserId: undefined,
      migrationVersion: 1,
    });

    expect(trackEvent.mock.calls[0]?.[0].properties).toStrictEqual({
      source: SeedlessIdentityMismatchSource.TokenRefresh,
      reason: SeedlessIdentityMismatchReason.MissingIdToken,
      expected_user_id: hashUserId('user-1'),
      actual_user_id: 'NONE',
      metadata_schema_version: 'v2',
    });
  });

  it('logs a tracking failure without throwing', async () => {
    const trackError = new Error('analytics unavailable');

    trackIdentityMismatchEvent({
      source: SeedlessIdentityMismatchSource.RotateRefreshToken,
      error: new SeedlessOnboardingError(
        SeedlessOnboardingControllerErrorMessage.IdentityMismatch,
      ),
      trackEvent: vi.fn().mockRejectedValue(trackError),
    });

    await vi.waitFor(() => {
      expect(logMock).toHaveBeenCalledWith(
        'Error tracking identity mismatch event',
        trackError,
      );
    });
  });
});
