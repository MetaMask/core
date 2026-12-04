import { encodeCBOR } from '@levischuck/tiny-cbor';
import { deriveStateFromMetadata } from '@metamask/base-controller';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MockAnyNamespace,
  MessengerActions,
  MessengerEvents,
} from '@metamask/messenger';
import {
  AuthConnection,
  getDefaultSeedlessOnboardingControllerState,
} from '@metamask/seedless-onboarding-controller';
import { bytesToHex, stringToBytes } from '@metamask/utils';
import type { Json } from '@metamask/utils';
import { sha256 } from '@noble/hashes/sha2';
import { describe, expect, it, vi } from 'vitest';

import {
  STUB_SEEDLESS_AUTH_DATA,
  StubAuthProvider,
  StubEscrowProvider,
  StubIdentifierAuthProvider,
  StubRecoveryLockProvider,
  StubSeedlessIdentifierAuthProvider,
  StubTrustedIdentifierStore,
  createAuthControllerToken,
} from '../tests/stubs.js';
import {
  generateSigningKey,
  generateWrapKey,
  hash,
  unixNow,
} from './crypto.js';
import {
  IncompleteMutationError,
  MfaRecoveryError,
  MutationRejectedError,
} from './errors.js';
import { ConfirmedLeaseInterruptedError } from './index.js';
import type {
  MfaRecoveryControllerMessenger,
  MfaRecoveryControllerOptions,
} from './MfaRecoveryController.js';
import { MfaRecoveryController } from './MfaRecoveryController.js';
import type {
  Identifier,
  IdentifierSession,
  KeyBoundIdentifierLogin,
  PendingOperation,
  RecoveredSecret,
  RecoveryEscrowProvider,
  RecoveryIdentifierAuthProvider,
  RegisterPayload,
  SeedlessAuthData,
  TrustedIdentifier,
  WritingPendingOperation,
} from './types.js';

const PASSKEY: Identifier = {
  type: 'passkey',
  namespace: 'example.com',
  value: 'cred-1',
  verifier: {
    rpId: 'example.com',
    credentialId: 'AQ',
    publicKey: { cose: 'Ag' },
  },
};

const SOCIAL: Identifier = {
  type: 'social',
  namespace: 'https://accounts.google.com',
  // keccak256('user@example.com')
  value: 'cfb15ca7270395d72219fd758f75a0c95e3f0a61d959222402f24051d08e9b32',
};

const SEEDLESS_STATE = getDefaultSeedlessOnboardingControllerState({
  authConnection: AuthConnection.Google,
  userId: SOCIAL.value,
  socialLoginEmail: 'user@example.com',
});

const OTHER_PASSKEY: Identifier = { ...PASSKEY, value: 'cred-2' };

const WALLET: Identifier = {
  type: 'siwe',
  namespace: 'example.com:1',
  value: '0xAbC0000000000000000000000000000000000001',
  verifier: { domain: 'example.com', chainId: 1 },
};

const IDENTIFIERS = [PASSKEY, SOCIAL];

const TRUSTED: TrustedIdentifier[] = [
  {
    type: 'passkey',
    rpIdHash: bytesToHex(sha256(stringToBytes('example.com'))),
    credentialId: '0x01',
    publicKey: '0x02',
  },
];

const SECRET = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
const SECRET_2 = new Uint8Array([8, 7, 6, 5, 4, 3, 2, 1]);
const REGISTERED_EPOCH = 1;

describe('MfaRecoveryController', () => {
  describe('constructor', () => {
    it('fills in missing initial state with defaults', async () => {
      await withController(({ controller }) => {
        expect(controller.state).toMatchInlineSnapshot(`
          {
            "lockId": null,
            "pendingOperation": null,
          }
        `);
      });
    });

    it('throws if no escrows are configured', () => {
      const rootMessenger = getRootMessenger();
      expect(
        () =>
          new MfaRecoveryController({
            messenger: getMessenger(rootMessenger),
            lockProvider: new StubRecoveryLockProvider(new StubAuthProvider()),
            identifierAuthProvider: new StubIdentifierAuthProvider(),
            trustedIdentifierStore: new StubTrustedIdentifierStore(),
            escrows: [],
          }),
      ).toThrow('At least one escrow is required');
    });

    it('throws if escrow ids are duplicated', async () => {
      const rootMessenger = getRootMessenger();
      const wrapKey = await generateWrapKey();
      const receiptKey = await generateSigningKey();
      expect(
        () =>
          new MfaRecoveryController({
            messenger: getMessenger(rootMessenger),
            lockProvider: new StubRecoveryLockProvider(new StubAuthProvider()),
            identifierAuthProvider: new StubIdentifierAuthProvider(),
            trustedIdentifierStore: new StubTrustedIdentifierStore(),
            escrows: [
              new StubEscrowProvider('escrow-a', wrapKey, receiptKey),
              new StubEscrowProvider('escrow-a', wrapKey, receiptKey),
            ],
          }),
      ).toThrow('Duplicate escrow id');
    });
  });

  describe('metadata', () => {
    it('includes expected state in debug snapshots', async () => {
      await withController(({ controller }) => {
        expect(
          deriveStateFromMetadata(
            controller.state,
            controller.metadata,
            'includeInDebugSnapshot',
          ),
        ).toMatchInlineSnapshot(`{}`);
      });
    });

    it('includes expected state in state logs', async () => {
      await withController(({ controller }) => {
        expect(
          deriveStateFromMetadata(
            controller.state,
            controller.metadata,
            'includeInStateLogs',
          ),
        ).toMatchInlineSnapshot(`{}`);
      });
    });

    it('persists expected state', async () => {
      await withController(({ controller }) => {
        expect(
          deriveStateFromMetadata(
            controller.state,
            controller.metadata,
            'persist',
          ),
        ).toMatchInlineSnapshot(`
          {
            "lockId": null,
            "pendingOperation": null,
          }
        `);
      });
    });

    it('exposes expected state to UI', async () => {
      await withController(({ controller }) => {
        expect(
          deriveStateFromMetadata(
            controller.state,
            controller.metadata,
            'usedInUi',
          ),
        ).toMatchInlineSnapshot(`{}`);
      });
    });
  });

  describe('recovery lock', () => {
    it('discards a write approval if the lease was invalidated during Auth', async () => {
      await withController(
        async ({ controller, authProvider, escrowA, lockProvider }) => {
          const acquire = vi
            .spyOn(lockProvider, 'acquire')
            .mockResolvedValueOnce({
              profileId: authProvider.profileId,
              remainingSeconds: () => {
                throw new MfaRecoveryError(
                  'Recovery lease was interrupted',
                  'recovery_lock_unavailable',
                );
              },
            });
          const approvals = vi.spyOn(authProvider, 'requestMfaApproval');
          const apply = vi.spyOn(escrowA, 'applyMutation');

          await expect(
            controller.register(SECRET, IDENTIFIERS),
          ).rejects.toMatchObject({ code: 'recovery_lock_unavailable' });
          expect(apply).not.toHaveBeenCalled();
          expect(controller.state.pendingOperation?.phase).toBe('authorizing');

          await controller.resume();

          expect(acquire).toHaveBeenCalledTimes(2);
          expect(approvals).toHaveBeenCalledTimes(3);
          expect(apply).toHaveBeenCalledOnce();
        },
      );
    });

    it('delegates public lease renewal without refreshing Auth directly', async () => {
      await withController(
        async ({ controller, lockProvider, authProvider }) => {
          const refresh = vi.spyOn(authProvider, 'refreshCanonicalProfileId');
          const acquire = vi.spyOn(lockProvider, 'acquire');

          await controller.acquireLock();

          expect(acquire).toHaveBeenCalledExactlyOnceWith(
            controller.state.lockId,
            undefined,
          );
          expect(refresh).not.toHaveBeenCalled();
        },
      );
    });

    it('rejects a lease for another profile before requesting a write approval', async () => {
      await withController(
        async ({ controller, lockProvider, authProvider }) => {
          vi.spyOn(lockProvider, 'acquire').mockResolvedValueOnce({
            profileId: 'profile-2',
            remainingSeconds: () => 360,
          });
          const authorize = vi.spyOn(authProvider, 'requestMfaApproval');

          await expect(
            controller.register(SECRET, IDENTIFIERS),
          ).rejects.toMatchObject({ code: 'recovery_lock_unavailable' });

          expect(authorize).not.toHaveBeenCalledWith(
            expect.objectContaining({ requireVerification: true }),
          );
        },
      );
    });

    it('does not retry when the lease covers the first approval', async () => {
      await withController(
        async ({ controller, lockProvider, authProvider, escrowA }) => {
          const acquire = vi.spyOn(lockProvider, 'acquire').mockResolvedValue({
            profileId: authProvider.profileId,
            remainingSeconds: () => 360,
          });
          const approve = vi.spyOn(authProvider, 'requestMfaApproval');
          const apply = vi.spyOn(escrowA, 'applyMutation');

          await controller.register(SECRET, IDENTIFIERS);

          expect(acquire).toHaveBeenCalledExactlyOnceWith(
            controller.state.lockId,
            0,
          );
          expect(approve).toHaveBeenCalledTimes(2); // Read approval, then write approval.
          expect(apply).toHaveBeenCalledOnce();
        },
      );
    });

    it.each([241, 0])(
      'requests a replacement approval with %i seconds left',
      async (remainingAfterApproval) => {
        let now = unixNow();
        let remainingSeconds = 360;
        await withController(
          { now: () => now },
          async ({ controller, lockProvider, authProvider, escrowA }) => {
            const expiresIn = 240;
            const acquire = vi
              .spyOn(lockProvider, 'acquire')
              .mockResolvedValueOnce({
                profileId: authProvider.profileId,
                remainingSeconds: () => remainingSeconds,
              })
              .mockResolvedValueOnce({
                profileId: authProvider.profileId,
                remainingSeconds: () => 360,
              });
            const apply = vi.spyOn(escrowA, 'applyMutation');
            const authorize =
              authProvider.requestMfaApproval.bind(authProvider);
            const approvals: string[] = [];
            const requestApproval = vi
              .spyOn(authProvider, 'requestMfaApproval')
              .mockImplementationOnce(authorize)
              .mockImplementation(async (request) => {
                now += 1;
                remainingSeconds = remainingAfterApproval;
                const result = await authorize(request);
                approvals.push(result.approval);
                return { ...result, expiresIn };
              });
            await controller.register(SECRET, IDENTIFIERS);

            expect(acquire.mock.calls).toStrictEqual([
              [controller.state.lockId, 0],
              [controller.state.lockId, expiresIn],
            ]);
            expect(requestApproval).toHaveBeenCalledTimes(3);
            expect(requestApproval.mock.calls[2]).toStrictEqual(
              requestApproval.mock.calls[1],
            );
            expect(acquire.mock.invocationCallOrder[1]).toBeGreaterThan(
              requestApproval.mock.invocationCallOrder[1],
            );
            expect(acquire.mock.invocationCallOrder[1]).toBeLessThan(
              requestApproval.mock.invocationCallOrder[2],
            );
            expect(approvals[1]).not.toBe(approvals[0]);
            expect(apply).toHaveBeenCalledTimes(1);
            expect(apply.mock.calls[0][1]).toBe(approvals[1]);
          },
        );
      },
    );

    it.each([
      ['the lease timing is invalid', NaN, 1, 2],
      ['the retry lease has expired', 0, 2, 3],
      ['the retry lease is still too short', 299, 2, 3],
    ] as const)(
      'does not write when %s',
      async (_, remainingSeconds, acquireCount, approvalCount) => {
        await withController(
          async ({ controller, lockProvider, authProvider, escrowA }) => {
            const acquire = vi
              .spyOn(lockProvider, 'acquire')
              .mockResolvedValue({
                profileId: authProvider.profileId,
                remainingSeconds: () => remainingSeconds,
              });
            const apply = vi.spyOn(escrowA, 'applyMutation');
            const requestApproval = vi.spyOn(
              authProvider,
              'requestMfaApproval',
            );

            await expect(
              controller.register(SECRET, IDENTIFIERS),
            ).rejects.toMatchObject({ code: 'recovery_lock_unavailable' });

            expect(acquire).toHaveBeenCalledTimes(acquireCount);
            expect(requestApproval).toHaveBeenCalledTimes(approvalCount);
            expect(apply).not.toHaveBeenCalled();
            expect(controller.state.pendingOperation?.phase).toBe(
              'authorizing',
            );
          },
        );
      },
    );

    it('acquires the lease with the same ID before every approval', async () => {
      await withController(
        async ({ controller, authProvider, lockProvider, escrowA }) => {
          const calls: string[] = [];
          const acquire = lockProvider.acquire.bind(lockProvider);
          vi.spyOn(lockProvider, 'acquire').mockImplementation(
            async (lockId) => {
              calls.push(`acquire ${lockId}`);
              return await acquire(lockId);
            },
          );
          const authorize = authProvider.requestMfaApproval.bind(authProvider);
          vi.spyOn(authProvider, 'requestMfaApproval').mockImplementation(
            async (params) => {
              calls.push('approval');
              return await authorize(params);
            },
          );
          const getIdentifiers = escrowA.getIdentifiers.bind(escrowA);
          vi.spyOn(escrowA, 'getIdentifiers').mockImplementation(
            async (token) => {
              calls.push('version check');
              return await getIdentifiers(token);
            },
          );

          await controller.register(SECRET, IDENTIFIERS);
          await controller.updateRecoverySecret(
            PASSKEY,
            SECRET_2,
            REGISTERED_EPOCH,
          );

          const { lockId } = controller.state;
          expect(calls).toStrictEqual([
            'approval',
            'version check',
            `acquire ${lockId}`,
            'approval',
            'version check',
            'approval',
            'version check',
            `acquire ${lockId}`,
            'approval',
            'version check',
          ]);
          expect(lockId).toStrictEqual(expect.any(String));
        },
      );
    });

    it('requests no mutation approval when another operation holds the lease', async () => {
      await withController(
        async ({ controller, authProvider, lockProvider }) => {
          lockProvider.lockId = 'other-operation';
          const authorize = vi.spyOn(authProvider, 'requestMfaApproval');

          await expect(
            controller.register(SECRET, IDENTIFIERS),
          ).rejects.toMatchObject({ code: 'recovery_lock_conflict' });
          expect(authorize).not.toHaveBeenCalledWith(
            expect.objectContaining({ requireVerification: true }),
          );
        },
      );
    });

    it('drops the lock ID when another operation holds the lease', async () => {
      await withController(async ({ controller, lockProvider }) => {
        lockProvider.lockId = 'other-operation';
        await expect(
          controller.register(SECRET, IDENTIFIERS),
        ).rejects.toMatchObject({ code: 'recovery_lock_conflict' });
        expect(controller.state.lockId).toBeNull();

        lockProvider.lockId = null;
        await controller.resume();
        expect(await controller.getPhase()).toBe('idle');
        expect(controller.state.lockId).toBe(lockProvider.lockId);
      });
    });

    it('retries an unconfirmed acquisition with the same lock ID', async () => {
      await withController(async ({ controller, lockProvider }) => {
        const acquire = vi
          .spyOn(lockProvider, 'acquire')
          .mockRejectedValueOnce(new Error('Lease request timed out'));
        const release = vi.spyOn(lockProvider, 'release');

        await expect(controller.acquireLock()).rejects.toMatchObject({
          message: 'Lease request timed out',
        });
        const { lockId } = controller.state;
        await controller.acquireLock();

        expect(lockId).toStrictEqual(expect.any(String));
        expect(acquire.mock.calls).toStrictEqual([
          [lockId, undefined],
          [lockId, undefined],
        ]);
        expect(release).not.toHaveBeenCalled();
      });
    });

    it('releases an interrupted, confirmed lease', async () => {
      await withController(async ({ controller, lockProvider }) => {
        const interrupted = new ConfirmedLeaseInterruptedError();
        const acquire = vi
          .spyOn(lockProvider, 'acquire')
          .mockRejectedValueOnce(interrupted);
        const release = vi.spyOn(lockProvider, 'release');

        await expect(controller.acquireLock()).rejects.toBe(interrupted);

        const [lockId] = acquire.mock.calls[0];
        expect(release).toHaveBeenCalledExactlyOnceWith(lockId);
        expect(controller.state.lockId).toBeNull();
      });
    });

    it('keeps the lock ID when cleanup of an interrupted lease fails', async () => {
      await withController(async ({ controller, lockProvider }) => {
        const interrupted = new ConfirmedLeaseInterruptedError();
        const acquire = vi
          .spyOn(lockProvider, 'acquire')
          .mockRejectedValueOnce(interrupted);
        vi.spyOn(lockProvider, 'release').mockRejectedValueOnce(
          new Error('Cannot release lease'),
        );

        await expect(controller.acquireLock()).rejects.toBe(interrupted);

        const [lockId] = acquire.mock.calls[0];
        expect(controller.state.lockId).toBe(lockId);
      });
    });

    it('drops the lock ID on release when another operation holds the lease', async () => {
      await withController(async ({ controller, lockProvider }) => {
        await controller.acquireLock();
        const release = vi.spyOn(lockProvider, 'release');
        release.mockRejectedValueOnce(
          new MfaRecoveryError('Unavailable', 'recovery_lock_unavailable'),
        );
        await expect(controller.releaseLock()).rejects.toMatchObject({
          code: 'recovery_lock_unavailable',
        });
        expect(controller.state.lockId).toStrictEqual(expect.any(String));

        lockProvider.lockId = 'other-operation';
        await controller.releaseLock();
        expect(controller.state.lockId).toBeNull();
        expect(lockProvider.lockId).toBe('other-operation');
      });
    });

    it('reuses the persisted lock ID and releases it', async () => {
      await withController(async ({ controller, lockProvider }) => {
        const acquire = vi.spyOn(lockProvider, 'acquire');
        await controller.acquireLock();
        const { lockId } = controller.state;
        await controller.acquireLock();
        expect(controller.state.lockId).toBe(lockId);
        expect(lockProvider.lockId).toBe(lockId);
        expect(acquire.mock.calls).toStrictEqual([
          [lockId, undefined],
          [lockId, undefined],
        ]);

        await controller.releaseLock();
        expect(controller.state.lockId).toBeNull();
        expect(lockProvider.lockId).toBeNull();
        await controller.releaseLock();
      });
    });

    it('reacquires an expired lease before an approval', async () => {
      await withController(async ({ controller, lockProvider }) => {
        await controller.acquireLock();
        const { lockId } = controller.state;
        lockProvider.lockId = null;

        await controller.register(SECRET, IDENTIFIERS);

        expect(lockProvider.lockId).toBe(lockId);
      });
    });

    it('keeps the lease while a mutation is pending', async () => {
      await withController(async ({ controller, escrowA, lockProvider }) => {
        escrowA.failNextApplyCount = 1;
        await expect(
          controller.register(SECRET, IDENTIFIERS),
        ).rejects.toBeInstanceOf(IncompleteMutationError);

        const { lockId } = controller.state;
        const interrupted = new ConfirmedLeaseInterruptedError();
        vi.spyOn(lockProvider, 'acquire').mockRejectedValueOnce(interrupted);
        const release = vi.spyOn(lockProvider, 'release');

        await expect(controller.acquireLock()).rejects.toBe(interrupted);
        await expect(controller.releaseLock()).rejects.toMatchObject({
          code: 'pending_mutation',
        });
        expect(release).not.toHaveBeenCalled();
        expect(controller.state.lockId).toBe(lockId);
      });
    });
  });

  describe('trustIdentifier', () => {
    // Creates PASSKEY: RP ID example.com, credential ID 0x01, COSE key 0x02.
    const attestationObject = Buffer.from(
      encodeCBOR(
        new Map([
          [
            'authData',
            new Uint8Array([
              ...sha256(stringToBytes('example.com')),
              0x45,
              ...new Uint8Array(4 + 16),
              0,
              1,
              0x01,
              0x02,
            ]),
          ],
        ]),
      ),
    ).toString('base64url');

    it('lets register use a witnessed passkey', async () => {
      await withController(async ({ controller, options }) => {
        options.trustedIdentifierStore.trusted = [];
        await expect(
          controller.register(SECRET, IDENTIFIERS),
        ).rejects.toMatchObject({ code: 'untrusted_identifier' });
        await controller.trustIdentifier({
          type: 'passkey',
          attestationObject,
        });
        await controller.register(SECRET, IDENTIFIERS);
        expect(await controller.getPhase()).toBe('idle');
      });
    });
  });

  describe('isTrusted', () => {
    it('accepts device-seen identifiers and SIWE only', async () => {
      await withController(async ({ controller }) => {
        expect(await controller.isTrusted(PASSKEY)).toBe(true);
        expect(
          await controller.isTrusted({
            type: 'siwe',
            namespace: 'eip155',
            value: '0xabc',
          }),
        ).toBe(true);
        await controller.untrustPasskey('AQ');
        expect(await controller.isTrusted(PASSKEY)).toBe(false);
      });
    });
  });

  describe('untrustPasskey', () => {
    it('stops register from accepting the passkey', async () => {
      await withController(async ({ controller }) => {
        await controller.untrustPasskey('AQ');
        await expect(
          controller.register(SECRET, IDENTIFIERS),
        ).rejects.toMatchObject({ code: 'untrusted_identifier' });
      });
    });

    it('keeps other passkeys trusted', async () => {
      await withController(async ({ controller }) => {
        await controller.untrustPasskey('Ag');
        expect(await controller.isTrusted(PASSKEY)).toBe(true);
      });
    });
  });

  describe('register', () => {
    it('reads identifiers and registers without pinging the escrows', async () => {
      await withController(async ({ controller, escrowA }) => {
        const ping = vi.spyOn(escrowA, 'isAvailable');
        const read = vi.spyOn(escrowA, 'getIdentifiers');

        await controller.getIdentifiers();
        await controller.register(SECRET, IDENTIFIERS);

        expect(ping).not.toHaveBeenCalled();
        expect(read).toHaveBeenCalledTimes(3);
      });
    });

    it('replicates the recovery secret to every escrow', async () => {
      await withController(async ({ controller, escrowA, escrowB }) => {
        const verifyReceipt = vi.spyOn(escrowA, 'verifyReceipt');
        const applyA = vi.spyOn(escrowA, 'applyMutation');
        const applyB = vi.spyOn(escrowB, 'applyMutation');
        await controller.register(SECRET, IDENTIFIERS);
        expect(controller.state.pendingOperation).toBeNull();
        expect(await controller.getPhase()).toBe('idle');
        expect(verifyReceipt.mock.calls[0][2]).toBe('escrow-a');

        const wrappedA = (applyA.mock.calls[0][3] as RegisterPayload)
          .recoverySecret;
        const wrappedB = (applyB.mock.calls[0][3] as RegisterPayload)
          .recoverySecret;
        expect(Object.keys(wrappedA).sort()).toStrictEqual([
          'ciphertext',
          'pkE',
        ]);
        expect(wrappedA.ciphertext).not.toBe(wrappedB.ciphertext);

        const recovered = await recover(controller, PASSKEY);
        expect(bytesToHex(recovered.recoverySecret)).toBe(bytesToHex(SECRET));
      });
    });

    it('rejects an empty recovery secret before requesting approval', async () => {
      await withController(async ({ controller, authProvider }) => {
        const auth = vi.spyOn(authProvider, 'requestMfaApproval');

        await expect(
          controller.register(new Uint8Array(0), IDENTIFIERS),
        ).rejects.toMatchObject({ code: 'invalid_recovery_secret' });

        expect(auth).not.toHaveBeenCalled();
        expect(await controller.getPhase()).toBe('idle');
      });
    });

    it.each([
      ['an AAL1 approval', { requireVerification: false }, {}],
      ['identifiers the approval does not bind', {}, { identifiers: [SOCIAL] }],
    ])(
      'rejects %s before writing',
      async (_name, paramsPatch, approvalPatch) => {
        await withController(async ({ controller, authProvider, escrowA }) => {
          const approve = authProvider.requestMfaApproval.bind(authProvider);
          vi.spyOn(authProvider, 'requestMfaApproval').mockImplementation(
            async (params) => ({
              ...(await approve({ ...params, ...paramsPatch })),
              ...approvalPatch,
            }),
          );
          const apply = vi.spyOn(escrowA, 'applyMutation');

          await expect(
            controller.register(SECRET, IDENTIFIERS),
          ).rejects.toMatchObject({ code: 'invalid_pending_operation' });
          expect(apply).not.toHaveBeenCalled();
        });
      },
    );

    it('publishes state changes through the stateChanged event', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const listener = vi.fn();
        rootMessenger.subscribe('MfaRecoveryController:stateChanged', listener);

        await controller.register(SECRET, IDENTIFIERS);

        expect(listener).toHaveBeenCalled();
        expect(listener).toHaveBeenLastCalledWith(
          { lockId: expect.any(String), pendingOperation: null },
          expect.any(Array),
        );
      });
    });

    it.each([
      [
        'a passkey with a swapped public key',
        [
          {
            ...PASSKEY,
            verifier: {
              ...(PASSKEY.verifier as object),
              publicKey: { cose: 'Aw' },
            },
          },
          SOCIAL,
        ],
      ],
      ['another social identity', [PASSKEY, { ...SOCIAL, value: 'attacker' }]],
    ])(
      'rejects %s no user device saw, before any approval',
      async (_name, identifiers) => {
        await withController(async ({ controller, authProvider }) => {
          const authorize = vi.spyOn(authProvider, 'requestMfaApproval');
          await expect(
            controller.register(SECRET, identifiers),
          ).rejects.toMatchObject({ code: 'untrusted_identifier' });
          expect(authorize).not.toHaveBeenCalled();
          expect(await controller.getPhase()).toBe('idle');
        });
      },
    );

    it('rejects an empty identifier list', async () => {
      await withController(async ({ controller }) => {
        await expect(controller.register(SECRET, [])).rejects.toThrow(
          'Requires at least 2 identifiers',
        );
      });
    });

    it('rejects a single identifier', async () => {
      await withController(async ({ controller }) => {
        await expect(controller.register(SECRET, [PASSKEY])).rejects.toThrow(
          'Requires at least 2 identifiers',
        );
      });
    });

    it('rejects duplicate identifiers', async () => {
      await withController(async ({ controller }) => {
        await expect(
          controller.register(SECRET, [PASSKEY, PASSKEY]),
        ).rejects.toThrow('Requires at least 2 identifiers');
      });
    });

    it('rejects a second registration for the same profile', async () => {
      await withController(async ({ controller }) => {
        await controller.register(SECRET, IDENTIFIERS);
        await expect(
          controller.register(SECRET, IDENTIFIERS),
        ).rejects.toMatchObject({ code: 'mutation_superseded' });
        expect(await controller.getPhase()).toBe('idle');
        await controller.updateRecoverySecret(
          PASSKEY,
          SECRET_2,
          REGISTERED_EPOCH,
        );
        expect(await controller.getPhase()).toBe('idle');
      });
    });

    it('does not write when an escrow wrap key is invalid', async () => {
      const escrowA = new StubEscrowProvider(
        'escrow-a',
        await generateWrapKey(),
        await generateSigningKey(),
      );
      const escrowB = new StubEscrowProvider(
        'escrow-b',
        {
          publicKey: new Uint8Array(0),
          privateKey: new Uint8Array(0),
        },
        await generateSigningKey(),
      );
      const applyA = vi.spyOn(escrowA, 'applyMutation');
      const applyB = vi.spyOn(escrowB, 'applyMutation');
      const controller = new MfaRecoveryController(
        getOptions(escrowA, escrowB),
      );

      await expect(controller.register(SECRET, IDENTIFIERS)).rejects.toThrow(
        'Invalid public key length: Public key must be exactly 32 bytes for X25519.',
      );

      expect(applyA).not.toHaveBeenCalled();
      expect(applyB).not.toHaveBeenCalled();
      expect(await controller.getPhase()).toBe('authorizing');
    });
  });

  describe('authenticateIdentifier', () => {
    it('rejects unknown identifier types', async () => {
      await withController(async ({ controller }) => {
        await expect(
          controller.authenticateIdentifier({
            type: 'unknown',
            namespace: 'example.com',
            value: 'unknown',
            verifier: null,
          }),
        ).rejects.toThrow('Unknown identifier type');
      });
    });

    it('binds the returned token to the read request', async () => {
      await withController(async ({ controller }) => {
        const session = await controller.authenticateIdentifier(PASSKEY);

        expect(session.token.requestHash).toBe(
          await hash({
            operation: 'getRecoverySecret',
            requestId: session.requestId,
            pkE: session.pkE,
          }),
        );
      });
    });

    it.each([
      {
        name: 'request id',
        update: (session: IdentifierSession): IdentifierSession => ({
          ...session,
          requestId: `${session.requestId}-tampered`,
        }),
      },
      {
        name: 'ephemeral public key',
        update: (session: IdentifierSession): IdentifierSession => {
          const pkE = new Uint8Array(session.pkE);
          pkE[0] = (pkE[0] + 1) % 256;
          return { ...session, pkE };
        },
      },
    ])('rejects a tampered $name', async ({ update }) => {
      await withController(async ({ controller }) => {
        const session = await controller.authenticateIdentifier(PASSKEY);

        await expect(
          controller.getRecoverySecret(update(session)),
        ).rejects.toMatchObject({
          code: 'invalid_identifier_session',
        });
      });
    });

    it('does not log in again when reading with a session', async () => {
      await withController(async ({ controller, options }) => {
        await controller.register(SECRET, IDENTIFIERS);
        const login = vi.spyOn(
          options.identifierAuthProvider,
          'getKeyBoundIdentifierLogin',
        );

        const session = await controller.authenticateIdentifier(PASSKEY);
        expect(login).toHaveBeenCalledTimes(1);

        await controller.getRecoverySecret(session);
        expect(login).toHaveBeenCalledTimes(1);
      });
    });

    it('allows a session to be reused for another read', async () => {
      await withController(async ({ controller }) => {
        await controller.register(SECRET, IDENTIFIERS);
        const session = await controller.authenticateIdentifier(PASSKEY);

        const first = await controller.getRecoverySecret(session);
        expect(first).toStrictEqual(
          expect.objectContaining({ epoch: REGISTERED_EPOCH }),
        );
        const second = await controller.getRecoverySecret(session);
        expect(second).toStrictEqual(
          expect.objectContaining({ epoch: REGISTERED_EPOCH }),
        );
      });
    });

    it('omits seedlessAuthData when the login returns none', async () => {
      await withController(async ({ controller, options }) => {
        const login = vi.spyOn(
          options.identifierAuthProvider,
          'getKeyBoundIdentifierLogin',
        );

        const result = await controller.authenticateIdentifier(SOCIAL);

        expect(login).toHaveBeenCalledTimes(1);
        expect(result).not.toHaveProperty('seedlessAuthData');
        expect(result.token.identifier).toStrictEqual(SOCIAL);
      });
    });

    it('rejects login tokens not bound to the request', async () => {
      const identifierAuthProvider = new StubIdentifierAuthProvider();
      vi.spyOn(
        identifierAuthProvider,
        'getKeyBoundIdentifierLogin',
      ).mockImplementation(async (params) => ({
        token: {
          identifier: params.identifier,
          proofPublicKey: params.proofPublicKey,
          requestHash: '0xother-request',
          notAfter: params.notAfter,
          providerAssertion: {},
        },
      }));
      await withController(
        { identifierAuthProvider },
        async ({ controller }) => {
          await expect(
            controller.authenticateIdentifier(PASSKEY),
          ).rejects.toMatchObject({ code: 'invalid_identifier_token' });
        },
      );
    });

    it('rejects login tokens with another notAfter', async () => {
      const identifierAuthProvider = new StubIdentifierAuthProvider();
      vi.spyOn(
        identifierAuthProvider,
        'getKeyBoundIdentifierLogin',
      ).mockImplementation(async (params) => ({
        token: {
          identifier: params.identifier,
          proofPublicKey: params.proofPublicKey,
          requestHash: params.requestHash,
          notAfter: params.notAfter + 60,
          providerAssertion: {},
        },
      }));
      await withController(
        { identifierAuthProvider },
        async ({ controller }) => {
          await expect(
            controller.authenticateIdentifier(PASSKEY),
          ).rejects.toMatchObject({ code: 'invalid_identifier_token' });
        },
      );
    });

    it('cannot read with an identifier session past its notAfter', async () => {
      await withController(async ({ controller, options }) => {
        await controller.register(SECRET, IDENTIFIERS);
        const earlier = new MfaRecoveryController({
          ...options,
          messenger: getMessenger(getRootMessenger()),
          now: (): number => unixNow() - 7 * 60,
        });
        const session = await earlier.authenticateIdentifier(PASSKEY);

        await expect(
          controller.getRecoverySecret(session),
        ).rejects.toMatchObject({ code: 'read_failed' });
      });
    });

    it('rejects login tokens for another identifier', async () => {
      const identifierAuthProvider = new StubIdentifierAuthProvider();
      vi.spyOn(
        identifierAuthProvider,
        'getKeyBoundIdentifierLogin',
      ).mockImplementation(async (params) => ({
        token: {
          identifier: OTHER_PASSKEY,
          proofPublicKey: params.proofPublicKey,
          requestHash: params.requestHash,
          notAfter: params.notAfter,
          providerAssertion: {},
        },
      }));
      await withController(
        { identifierAuthProvider },
        async ({ controller }) => {
          await expect(
            controller.authenticateIdentifier(PASSKEY),
          ).rejects.toMatchObject({ code: 'invalid_identifier_token' });
        },
      );
    });

    it('rejects updateRecoverySecret when the token is for another identifier', async () => {
      await withController(async ({ controller, options }) => {
        await controller.register(SECRET, IDENTIFIERS);
        vi.spyOn(
          options.identifierAuthProvider,
          'getKeyBoundIdentifierLogin',
        ).mockImplementation(async (params) => ({
          token: {
            identifier: OTHER_PASSKEY,
            proofPublicKey: params.proofPublicKey,
            requestHash: params.requestHash,
            notAfter: params.notAfter,
            providerAssertion: {},
          },
        }));

        await expect(
          controller.updateRecoverySecret(PASSKEY, SECRET_2, REGISTERED_EPOCH),
        ).rejects.toMatchObject({ code: 'invalid_identifier_token' });
      });
    });

    describe('with a seedless login provider', () => {
      it('returns seedless auth data beside key-bound recovery session from one login', async () => {
        const identifierAuthProvider = new StubSeedlessIdentifierAuthProvider();
        await withController(
          { identifierAuthProvider },
          async ({ controller }) => {
            const login = vi.spyOn(
              identifierAuthProvider,
              'getKeyBoundIdentifierLogin',
            );

            const session = await controller.authenticateIdentifier(SOCIAL);

            expect(login).toHaveBeenCalledTimes(1);
            expect(session.seedlessAuthData).toStrictEqual(
              STUB_SEEDLESS_AUTH_DATA,
            );
            expect(session.token.identifier).toStrictEqual(SOCIAL);
            expect(session.token.providerAssertion).toMatchObject({
              providerIdToken: 'provider-id-token',
            });
            expect(session.token.proofPublicKey).toStrictEqual(
              login.mock.calls[0][0].proofPublicKey,
            );
            expect(session.token.requestHash).toBe(
              await hash({
                operation: 'getRecoverySecret',
                requestId: session.requestId,
                pkE: session.pkE,
              }),
            );
            expect(session.proofPrivateKey).toBeInstanceOf(Uint8Array);
            expect(session.ephemeralPrivateKey).toBeInstanceOf(Uint8Array);
          },
        );
      });

      it('is callable through the messenger', async () => {
        await withController(
          { identifierAuthProvider: new StubSeedlessIdentifierAuthProvider() },
          async ({ rootMessenger }) => {
            const result = await rootMessenger.call(
              'MfaRecoveryController:authenticateIdentifier',
              SOCIAL,
            );

            expect(result.seedlessAuthData).toStrictEqual(
              STUB_SEEDLESS_AUTH_DATA,
            );
            expect(result.token).toBeDefined();
          },
        );
      });

      it('reads the recovery secret with the same session without another login', async () => {
        const identifierAuthProvider = new StubSeedlessIdentifierAuthProvider();
        await withController(
          { identifierAuthProvider },
          async ({ controller }) => {
            await controller.register(SECRET, IDENTIFIERS);
            const login = vi.spyOn(
              identifierAuthProvider,
              'getKeyBoundIdentifierLogin',
            );

            const session = await controller.authenticateIdentifier(SOCIAL);
            const recovered = await controller.getRecoverySecret(session);

            expect(bytesToHex(recovered.recoverySecret)).toBe(
              bytesToHex(SECRET),
            );
            expect(recovered.epoch).toBe(REGISTERED_EPOCH);
            expect(login).toHaveBeenCalledTimes(1);
          },
        );
      });

      it('does not send seedless auth data to escrows', async () => {
        await withController(
          { identifierAuthProvider: new StubSeedlessIdentifierAuthProvider() },
          async ({ controller, escrowA }) => {
            await controller.register(SECRET, IDENTIFIERS);
            const getSecret = vi.spyOn(escrowA, 'getSecret');

            const session = await controller.authenticateIdentifier(SOCIAL);
            await controller.getRecoverySecret(session);

            const sent = JSON.stringify(getSecret.mock.calls[0]);
            for (const token of [
              ...STUB_SEEDLESS_AUTH_DATA.idTokens,
              STUB_SEEDLESS_AUTH_DATA.accessToken,
              STUB_SEEDLESS_AUTH_DATA.metadataAccessToken,
              STUB_SEEDLESS_AUTH_DATA.refreshToken,
              STUB_SEEDLESS_AUTH_DATA.revokeToken,
            ]) {
              expect(sent).not.toContain(token);
            }
            expect(session.seedlessAuthData).toBeDefined();
            expect(getSecret.mock.calls[0][1].token).not.toHaveProperty(
              'seedlessAuthData',
            );
          },
        );
      });

      it('does not request an AAL2 approval while authenticating', async () => {
        await withController(
          { identifierAuthProvider: new StubSeedlessIdentifierAuthProvider() },
          async ({ controller, authProvider }) => {
            const authorize = vi.spyOn(authProvider, 'requestMfaApproval');

            await controller.authenticateIdentifier(SOCIAL);

            expect(authorize).not.toHaveBeenCalled();
          },
        );
      });

      it('returns only the documented seedless auth data fields', async () => {
        const identifierAuthProvider = new StubSeedlessIdentifierAuthProvider();
        identifierAuthProvider.seedlessAuthData = {
          ...STUB_SEEDLESS_AUTH_DATA,
          skipLock: true,
          aal: 2,
        } as SeedlessAuthData;
        await withController(
          { identifierAuthProvider },
          async ({ controller }) => {
            const session = await controller.authenticateIdentifier(SOCIAL);

            expect(session.seedlessAuthData).toStrictEqual(
              STUB_SEEDLESS_AUTH_DATA,
            );
          },
        );
      });

      it('accepts seedless auth data without optional fields', async () => {
        const {
          groupedAuthConnectionId: _groupedAuthConnectionId,
          socialLoginEmail: _socialLoginEmail,
          ...required
        } = STUB_SEEDLESS_AUTH_DATA;
        const identifierAuthProvider = new StubSeedlessIdentifierAuthProvider();
        identifierAuthProvider.seedlessAuthData = required;
        await withController(
          { identifierAuthProvider },
          async ({ controller }) => {
            const session = await controller.authenticateIdentifier(SOCIAL);

            expect(session.seedlessAuthData).toStrictEqual(required);
          },
        );
      });

      it('returns seedless auth data without revokeToken for the client to check', async () => {
        const { revokeToken: _revokeToken, ...withoutRevoke } =
          STUB_SEEDLESS_AUTH_DATA;
        const identifierAuthProvider = new StubSeedlessIdentifierAuthProvider();
        identifierAuthProvider.seedlessAuthData = withoutRevoke;
        await withController(
          { identifierAuthProvider },
          async ({ controller }) => {
            const session = await controller.authenticateIdentifier(SOCIAL);

            expect(session.seedlessAuthData).toStrictEqual(withoutRevoke);
          },
        );
      });

      it('rejects seedless auth data whose authConnection does not match the identifier', async () => {
        const identifierAuthProvider = new StubSeedlessIdentifierAuthProvider();
        identifierAuthProvider.seedlessAuthData = {
          ...STUB_SEEDLESS_AUTH_DATA,
          authConnection: AuthConnection.Apple,
        };
        await withController(
          { identifierAuthProvider },
          async ({ controller }) => {
            await expect(
              controller.authenticateIdentifier(SOCIAL),
            ).rejects.toMatchObject({ code: 'invalid_seedless_auth_data' });
          },
        );
      });

      it('accepts a token that discovers the provider subject when request value is empty', async () => {
        const socialWithoutSubject: Identifier = { ...SOCIAL, value: '' };
        const providerSubject = 'provider-oidc-sub';
        const identifierAuthProvider = new StubSeedlessIdentifierAuthProvider();
        const login = identifierAuthProvider.getKeyBoundIdentifierLogin.bind(
          identifierAuthProvider,
        );
        vi.spyOn(
          identifierAuthProvider,
          'getKeyBoundIdentifierLogin',
        ).mockImplementation(async (params) => {
          const result = await login(params);
          return {
            ...result,
            token: {
              ...result.token,
              identifier: {
                ...params.identifier,
                value: providerSubject,
              },
            },
          };
        });
        await withController(
          { identifierAuthProvider },
          async ({ controller }) => {
            const session =
              await controller.authenticateIdentifier(socialWithoutSubject);

            expect(session.seedlessAuthData).toStrictEqual(
              STUB_SEEDLESS_AUTH_DATA,
            );
            expect(session.token.identifier).toStrictEqual({
              ...socialWithoutSubject,
              value: providerSubject,
            });
          },
        );
      });

      it('rejects an empty request value when the token also has an empty value', async () => {
        const socialWithoutSubject: Identifier = { ...SOCIAL, value: '' };
        const identifierAuthProvider = new StubSeedlessIdentifierAuthProvider();
        await withController(
          { identifierAuthProvider },
          async ({ controller }) => {
            await expect(
              controller.authenticateIdentifier(socialWithoutSubject),
            ).rejects.toMatchObject({ code: 'invalid_identifier_token' });
          },
        );
      });

      it('rejects seedless auth data for a non-social identifier', async () => {
        const identifierAuthProvider = new StubSeedlessIdentifierAuthProvider();
        await withController(
          { identifierAuthProvider },
          async ({ controller }) => {
            await expect(
              controller.authenticateIdentifier(PASSKEY),
            ).rejects.toMatchObject({ code: 'invalid_seedless_auth_data' });
          },
        );
      });

      it('returns a recovery session without seedless auth data when the login returns none', async () => {
        const identifierAuthProvider = new StubSeedlessIdentifierAuthProvider();
        identifierAuthProvider.seedlessAuthData = undefined;
        await withController(
          { identifierAuthProvider },
          async ({ controller }) => {
            await controller.register(SECRET, IDENTIFIERS);

            const result = await controller.authenticateIdentifier(PASSKEY);
            const recovered = await controller.getRecoverySecret(result);

            expect(result).not.toHaveProperty('seedlessAuthData');
            expect(bytesToHex(recovered.recoverySecret)).toBe(
              bytesToHex(SECRET),
            );
          },
        );
      });

      it.each([
        {
          name: 'a missing access token',
          update: ({
            accessToken: _accessToken,
            ...rest
          }: SeedlessAuthData): unknown => rest,
        },
        {
          name: 'a missing metadata access token',
          update: ({
            metadataAccessToken: _metadataAccessToken,
            ...rest
          }: SeedlessAuthData): unknown => rest,
        },
        {
          name: 'an empty refresh token',
          update: (data: SeedlessAuthData): unknown => ({
            ...data,
            refreshToken: '',
          }),
        },
        {
          name: 'no ID tokens',
          update: (data: SeedlessAuthData): unknown => ({
            ...data,
            idTokens: [],
          }),
        },
        {
          name: 'an empty ID token',
          update: (data: SeedlessAuthData): unknown => ({
            ...data,
            idTokens: [''],
          }),
        },
        {
          name: 'a missing user id',
          update: ({ userId: _userId, ...rest }: SeedlessAuthData): unknown =>
            rest,
        },
        {
          name: 'a non-string revoke token',
          update: (data: SeedlessAuthData): unknown => ({
            ...data,
            revokeToken: 1,
          }),
        },
        {
          name: 'an empty revoke token',
          update: (data: SeedlessAuthData): unknown => ({
            ...data,
            revokeToken: '',
          }),
        },
        {
          name: 'an unsupported auth connection',
          update: (data: SeedlessAuthData): unknown => ({
            ...data,
            authConnection: 'facebook',
          }),
        },
        {
          name: 'a non-object value',
          update: (): unknown => 'seedless-tokens',
        },
      ])('rejects seedless auth data with $name', async ({ update }) => {
        const identifierAuthProvider = new StubSeedlessIdentifierAuthProvider();
        identifierAuthProvider.seedlessAuthData = update(
          STUB_SEEDLESS_AUTH_DATA,
        ) as SeedlessAuthData;
        await withController(
          { identifierAuthProvider },
          async ({ controller }) => {
            await expect(
              controller.authenticateIdentifier(SOCIAL),
            ).rejects.toMatchObject({ code: 'invalid_seedless_auth_data' });
          },
        );
      });

      it.each([
        {
          name: 'no login result',
          update: (): unknown => undefined,
        },
        {
          name: 'no token',
          update: ({ seedlessAuthData }: KeyBoundIdentifierLogin): unknown => ({
            seedlessAuthData,
          }),
        },
        {
          name: 'a null token',
          update: (login: KeyBoundIdentifierLogin): unknown => ({
            ...login,
            token: null,
          }),
        },
        {
          name: 'a token bound to another request',
          update: (login: KeyBoundIdentifierLogin): unknown => ({
            ...login,
            token: { ...login.token, requestHash: '0xother' },
          }),
        },
        {
          name: 'a token bound to another proof key',
          update: (login: KeyBoundIdentifierLogin): unknown => ({
            ...login,
            token: { ...login.token, proofPublicKey: new Uint8Array(32) },
          }),
        },
        {
          name: 'a token with a non-byte proof key',
          update: (login: KeyBoundIdentifierLogin): unknown => ({
            ...login,
            token: {
              ...login.token,
              proofPublicKey: bytesToHex(login.token.proofPublicKey),
            },
          }),
        },
        {
          name: 'a token for another identifier',
          update: (login: KeyBoundIdentifierLogin): unknown => ({
            ...login,
            token: {
              ...login.token,
              identifier: {
                ...SOCIAL,
                value: 'other-user',
              },
            },
          }),
        },
        {
          name: 'a token with a different identifier type',
          update: (login: KeyBoundIdentifierLogin): unknown => ({
            ...login,
            token: {
              ...login.token,
              identifier: {
                ...SOCIAL,
                type: 'passkey',
              },
            },
          }),
        },
        {
          name: 'a token with a different identifier namespace',
          update: (login: KeyBoundIdentifierLogin): unknown => ({
            ...login,
            token: {
              ...login.token,
              identifier: {
                ...SOCIAL,
                namespace: 'https://appleid.apple.com',
              },
            },
          }),
        },
      ])('rejects a login with $name', async ({ update }) => {
        const identifierAuthProvider = new StubSeedlessIdentifierAuthProvider();
        const login = identifierAuthProvider.getKeyBoundIdentifierLogin.bind(
          identifierAuthProvider,
        );
        vi.spyOn(
          identifierAuthProvider,
          'getKeyBoundIdentifierLogin',
        ).mockImplementation(
          async (params) =>
            update(await login(params)) as KeyBoundIdentifierLogin,
        );
        await withController(
          { identifierAuthProvider },
          async ({ controller }) => {
            await expect(
              controller.authenticateIdentifier(SOCIAL),
            ).rejects.toMatchObject({ code: 'invalid_identifier_token' });
          },
        );
      });

      it('propagates a failed provider token exchange', async () => {
        const identifierAuthProvider = new StubSeedlessIdentifierAuthProvider();
        vi.spyOn(
          identifierAuthProvider,
          'getKeyBoundIdentifierLogin',
        ).mockRejectedValue(new Error('token exchange failed'));
        await withController(
          { identifierAuthProvider },
          async ({ controller }) => {
            await expect(
              controller.authenticateIdentifier(SOCIAL),
            ).rejects.toThrow('token exchange failed');
          },
        );
      });

      it('does not send seedless auth data to escrows on writes', async () => {
        const identifierAuthProvider = new StubSeedlessIdentifierAuthProvider();
        await withController(
          { identifierAuthProvider },
          async ({ controller, escrowA }) => {
            await controller.register(SECRET, IDENTIFIERS);
            const login = vi.spyOn(
              identifierAuthProvider,
              'getKeyBoundIdentifierLogin',
            );
            const applyMutation = vi.spyOn(escrowA, 'applyMutation');

            await controller.updateRecoverySecret(
              SOCIAL,
              SECRET_2,
              REGISTERED_EPOCH,
            );

            expect(login).toHaveBeenCalledTimes(1);
            const sent = JSON.stringify(applyMutation.mock.calls[0]);
            for (const token of [
              ...STUB_SEEDLESS_AUTH_DATA.idTokens,
              STUB_SEEDLESS_AUTH_DATA.accessToken,
              STUB_SEEDLESS_AUTH_DATA.metadataAccessToken,
              STUB_SEEDLESS_AUTH_DATA.refreshToken,
              STUB_SEEDLESS_AUTH_DATA.revokeToken,
            ]) {
              expect(sent).not.toContain(token);
            }
          },
        );
      });

      it('ignores invalid seedless auth data on writes', async () => {
        const identifierAuthProvider = new StubSeedlessIdentifierAuthProvider();
        identifierAuthProvider.seedlessAuthData = {
          ...STUB_SEEDLESS_AUTH_DATA,
          authConnection: AuthConnection.Apple,
        };
        await withController(
          { identifierAuthProvider },
          async ({ controller }) => {
            await controller.register(SECRET, IDENTIFIERS);

            expect(
              await controller.updateRecoverySecret(
                SOCIAL,
                SECRET_2,
                REGISTERED_EPOCH,
              ),
            ).toBeUndefined();
          },
        );
      });

      it('rejects empty identifier values on writes even when the token discovers a subject', async () => {
        const socialWithoutSubject: Identifier = { ...SOCIAL, value: '' };
        const identifierAuthProvider = new StubSeedlessIdentifierAuthProvider();
        const login = identifierAuthProvider.getKeyBoundIdentifierLogin.bind(
          identifierAuthProvider,
        );
        vi.spyOn(
          identifierAuthProvider,
          'getKeyBoundIdentifierLogin',
        ).mockImplementation(async (params) => {
          const result = await login(params);
          return {
            ...result,
            token: {
              ...result.token,
              identifier: {
                ...params.identifier,
                value: 'provider-oidc-sub',
              },
            },
          };
        });
        await withController(
          { identifierAuthProvider },
          async ({ controller }) => {
            await controller.register(SECRET, IDENTIFIERS);

            await expect(
              controller.updateRecoverySecret(
                socialWithoutSubject,
                SECRET_2,
                REGISTERED_EPOCH,
              ),
            ).rejects.toMatchObject({ code: 'identifier_not_enrolled' });
          },
        );
      });
    });
  });

  describe('getRecoverySecret', () => {
    it('requests a request-bound AAL2 approval for each read', async () => {
      await withController(async ({ controller, authProvider, escrowA }) => {
        await controller.register(SECRET, IDENTIFIERS);
        const authorize = vi.spyOn(authProvider, 'requestMfaApproval');
        const generateChallenge = vi.spyOn(escrowA, 'generateChallenge');
        const session = await controller.authenticateIdentifier(PASSKEY);
        await controller.getRecoverySecret(session);
        expect(authorize).toHaveBeenCalledExactlyOnceWith({
          requestHash: session.token.requestHash,
          audiences: ['stub-audience', 'stub-audience'],
          requireVerification: true,
          includeIdentifiers: true,
          reason: { operation: 'mfa_recovery' },
        });
        const { approval } = await authorize.mock.results[0].value;
        expect(generateChallenge).toHaveBeenCalledExactlyOnceWith(approval);
      });
    });

    it('reads the highest version while a mutation is writing', async () => {
      await withController(async ({ controller, escrowA }) => {
        await controller.register(SECRET, IDENTIFIERS);
        escrowA.failNextApplyCount = 1;
        await expect(
          controller.updateRecoverySecret(PASSKEY, SECRET_2, REGISTERED_EPOCH),
        ).rejects.toBeInstanceOf(IncompleteMutationError);

        const recovered = await recover(controller, PASSKEY);

        expect(bytesToHex(recovered.recoverySecret)).toBe(bytesToHex(SECRET_2));
        expect(recovered.epoch).toBe(REGISTERED_EPOCH + 1);
        expect(await controller.getPhase()).toBe('writing');
      });
    });

    it('returns the selected epoch so a later update can be formed', async () => {
      await withController(async ({ controller }) => {
        await controller.register(SECRET, IDENTIFIERS);
        const recovered = await recover(controller, PASSKEY);

        expect(bytesToHex(recovered.recoverySecret)).toBe(bytesToHex(SECRET));
        expect(recovered.epoch).toBe(REGISTERED_EPOCH);

        await controller.updateRecoverySecret(
          PASSKEY,
          SECRET_2,
          recovered.epoch,
        );
        const afterUpdate = await recover(controller, PASSKEY);
        expect(bytesToHex(afterUpdate.recoverySecret)).toBe(
          bytesToHex(SECRET_2),
        );
        expect(afterUpdate.epoch).toBe(REGISTERED_EPOCH + 1);
      });
    });

    it('returns the highest consistent version when one escrow is down', async () => {
      await withController(async ({ controller, escrowB }) => {
        await controller.register(SECRET, IDENTIFIERS);
        escrowB.available = false;
        const recovered = await recover(controller, PASSKEY);
        expect(bytesToHex(recovered.recoverySecret)).toBe(bytesToHex(SECRET));
      });
    });

    it('continues reading when an escrow availability check fails', async () => {
      await withController(async ({ controller, escrowA }) => {
        await controller.register(SECRET, IDENTIFIERS);
        vi.spyOn(escrowA, 'isAvailable').mockRejectedValue(
          new Error('health check failed'),
        );

        const recovered = await recover(controller, PASSKEY);

        expect(bytesToHex(recovered.recoverySecret)).toBe(bytesToHex(SECRET));
      });
    });

    it('continues reading when key-bound authorization fails for one escrow', async () => {
      await withController(async ({ controller, escrowA }) => {
        await controller.register(SECRET, IDENTIFIERS);
        vi.spyOn(escrowA, 'generateChallenge').mockRejectedValue(
          new Error('challenge failed'),
        );

        const recovered = await recover(controller, PASSKEY);

        expect(bytesToHex(recovered.recoverySecret)).toBe(bytesToHex(SECRET));
      });
    });

    it('continues reading when an escrow returns an unexpected wrap key id', async () => {
      await withController(async ({ controller, escrowA }) => {
        await controller.register(SECRET, IDENTIFIERS);
        vi.spyOn(escrowA, 'getSecret').mockResolvedValue({
          recoverySecret: { ciphertext: new Uint8Array([0xaa]) },
          version: 1,
          lastMutationId: '0x',
          wrapKeyId: '0xdead',
        });
        const recovered = await recover(controller, PASSKEY);
        expect(bytesToHex(recovered.recoverySecret)).toBe(bytesToHex(SECRET));
      });
    });

    it('accepts matching secrets written by different mutations', async () => {
      await withController(async ({ controller, escrowB }) => {
        await controller.register(SECRET, IDENTIFIERS);
        escrowB.patchRecord('profile-1', { lastMutationId: '0xrepair' });

        const recovered = await recover(controller, PASSKEY);

        expect(bytesToHex(recovered.recoverySecret)).toBe(bytesToHex(SECRET));
      });
    });

    it('throws when matching versions hold different secrets', async () => {
      await withController(async ({ controller, escrowB }) => {
        await controller.register(SECRET, IDENTIFIERS);
        escrowB.patchRecord('profile-1', {
          recoverySecret: bytesToHex(SECRET_2),
        });
        await expect(recover(controller, PASSKEY)).rejects.toThrow(
          'Replica corruption',
        );
      });
    });

    it('throws when no escrow is available', async () => {
      await withController(async ({ controller, escrowA, escrowB }) => {
        escrowA.available = false;
        escrowB.available = false;
        await expect(recover(controller, PASSKEY)).rejects.toThrow(
          'No escrow is available',
        );
      });
    });

    it('throws when every available escrow fails the read', async () => {
      await withController(async ({ controller, escrowA, escrowB }) => {
        await controller.register(SECRET, IDENTIFIERS);
        escrowA.failGetSecret = true;
        escrowB.failGetSecret = true;
        await expect(recover(controller, PASSKEY)).rejects.toThrow(
          'No escrow returned a recovery secret',
        );
      });
    });
  });

  describe('configured escrows', () => {
    it('uses a snapshot of the configured escrow array', async () => {
      await withController(
        async ({ controller, escrowA, escrowB, options }) => {
          options.escrows.splice(0, options.escrows.length);

          await controller.register(SECRET, IDENTIFIERS);

          expect(await escrowA.getRecoveryMetadata('profile-1')).toStrictEqual({
            version: 1,
            lastMutationId: expect.any(String) as string,
          });
          expect(await escrowB.getRecoveryMetadata('profile-1')).toStrictEqual({
            version: 1,
            lastMutationId: expect.any(String) as string,
          });
        },
      );
    });
  });

  describe('updateRecoverySecret', () => {
    it('replaces the secret at every escrow', async () => {
      await withController(async ({ controller, escrowA }) => {
        const generateChallenge = vi.spyOn(escrowA, 'generateChallenge');
        await controller.register(SECRET, IDENTIFIERS);
        const apply = vi.spyOn(escrowA, 'applyMutation');
        await controller.updateRecoverySecret(
          PASSKEY,
          SECRET_2,
          REGISTERED_EPOCH,
        );
        expect(generateChallenge).toHaveBeenCalledExactlyOnceWith(
          apply.mock.calls[0][1],
        );
        const recovered = await recover(controller, PASSKEY);
        expect(bytesToHex(recovered.recoverySecret)).toBe(bytesToHex(SECRET_2));
      });
    });

    it('rejects an empty recovery secret before requesting approval', async () => {
      await withController(async ({ controller, authProvider }) => {
        await controller.register(SECRET, IDENTIFIERS);
        const auth = vi.spyOn(authProvider, 'requestMfaApproval');

        await expect(
          controller.updateRecoverySecret(
            PASSKEY,
            new Uint8Array(0),
            REGISTERED_EPOCH,
          ),
        ).rejects.toMatchObject({ code: 'invalid_recovery_secret' });

        expect(auth).not.toHaveBeenCalled();
        expect(await controller.getPhase()).toBe('idle');
      });
    });

    it('stops before write approval when a configured escrow cannot be read', async () => {
      await withController(async ({ controller, escrowB, options }) => {
        await controller.register(SECRET, IDENTIFIERS);
        const error = new Error('Escrow read failed');
        vi.spyOn(escrowB, 'getIdentifiers').mockRejectedValueOnce(error);
        const auth = vi.spyOn(options.authProvider, 'requestMfaApproval');

        await expect(
          controller.updateRecoverySecret(PASSKEY, SECRET_2, REGISTERED_EPOCH),
        ).rejects.toBe(error);

        expect(auth.mock.calls).toStrictEqual([
          [expect.objectContaining({ requireVerification: false })],
        ]);
        expect(await controller.getPhase()).toBe('idle');
      });
    });

    it('does not authorize a resumed authorizing mutation when an escrow is unavailable', async () => {
      await withController(async ({ controller, escrowB, options }) => {
        await controller.register(SECRET, IDENTIFIERS);
        const authorize = options.authProvider.requestMfaApproval.bind(
          options.authProvider,
        );
        const auth = vi
          .spyOn(options.authProvider, 'requestMfaApproval')
          .mockImplementationOnce(authorize)
          .mockRejectedValueOnce(new Error('auth down'));
        await expect(
          controller.updateRecoverySecret(PASSKEY, SECRET_2, REGISTERED_EPOCH),
        ).rejects.toThrow('auth down');
        expect(await controller.getPhase()).toBe('authorizing');

        escrowB.available = false;
        auth.mockClear();
        await expect(controller.resume()).rejects.toThrow(
          'All configured escrows are required for mutation',
        );
        expect(auth).not.toHaveBeenCalled();
        expect(await controller.getPhase()).toBe('authorizing');
        await controller.abort();
      });
    });

    it('does not write a resumed authorizing mutation behind another write', async () => {
      await withController(
        async ({ controller, escrowA, escrowB, options }) => {
          await controller.register(SECRET, IDENTIFIERS);
          const authorize = options.authProvider.requestMfaApproval.bind(
            options.authProvider,
          );
          vi.spyOn(options.authProvider, 'requestMfaApproval')
            .mockImplementationOnce(authorize)
            .mockRejectedValueOnce(new Error('auth down'));
          await expect(
            controller.updateRecoverySecret(
              PASSKEY,
              SECRET_2,
              REGISTERED_EPOCH,
            ),
          ).rejects.toThrow('auth down');
          escrowA.patchRecord('profile-1', { version: 2 });

          await expect(controller.resume()).rejects.toMatchObject({
            code: 'mutation_superseded',
          });

          expect(await escrowB.getRecoveryMetadata('profile-1')).toMatchObject({
            version: 1,
          });
          expect(await controller.getPhase()).toBe('idle');
        },
      );
    });

    it('confirms a write that landed without a receipt before writing the rest', async () => {
      await withController(async ({ controller, escrowA, escrowB }) => {
        await controller.register(SECRET, IDENTIFIERS);
        const apply = escrowA.applyMutation.bind(escrowA);
        const applyA = vi
          .spyOn(escrowA, 'applyMutation')
          .mockImplementationOnce(async (...args) => {
            await apply(...args);
            throw new Error('timeout');
          });
        escrowB.failNextApplyCount = 1;
        await expect(
          controller.updateRecoverySecret(PASSKEY, SECRET_2, REGISTERED_EPOCH),
        ).rejects.toBeInstanceOf(IncompleteMutationError);
        applyA.mockClear();
        const applyB = vi.spyOn(escrowB, 'applyMutation');

        await controller.resume();

        expect(applyA).not.toHaveBeenCalled();
        expect(applyB).toHaveBeenCalledTimes(1);
        expect(await escrowB.getRecoveryMetadata('profile-1')).toMatchObject({
          version: 2,
        });
        expect(await controller.getPhase()).toBe('idle');
      });
    });

    it('does not write when one escrow cannot be authorized', async () => {
      await withController(async ({ controller, escrowA, escrowB }) => {
        await controller.register(SECRET, IDENTIFIERS);
        vi.spyOn(escrowA, 'generateChallenge').mockRejectedValue(
          new Error('challenge failed'),
        );
        const applyA = vi.spyOn(escrowA, 'applyMutation');
        const applyB = vi.spyOn(escrowB, 'applyMutation');

        await expect(
          controller.updateRecoverySecret(PASSKEY, SECRET_2, REGISTERED_EPOCH),
        ).rejects.toThrow('Unable to authorize every escrow');

        expect(applyA).not.toHaveBeenCalled();
        expect(applyB).not.toHaveBeenCalled();
        expect(await controller.getPhase()).toBe('authorizing');
        await controller.abort();
        expect(await controller.getPhase()).toBe('idle');
      });
    });

    it('persists writing state when every escrow apply fails', async () => {
      await withController(async ({ controller, escrowA, escrowB }) => {
        await controller.register(SECRET, IDENTIFIERS);
        escrowA.failNextApplyCount = 1;
        escrowB.failNextApplyCount = 1;

        await expect(
          controller.updateRecoverySecret(PASSKEY, SECRET_2, REGISTERED_EPOCH),
        ).rejects.toBeInstanceOf(IncompleteMutationError);
        expect(await controller.getPhase()).toBe('writing');
        await controller.resume();
        expect(await controller.getPhase()).toBe('idle');
      });
    });

    it('persists writing state before the first escrow write', async () => {
      await withController(async ({ controller, escrowA }) => {
        await controller.register(SECRET, IDENTIFIERS);

        let releaseApply = (): void => undefined;
        let resolveApplyStarted = (): void => undefined;
        const applyGate = new Promise<void>((resolve) => {
          releaseApply = resolve;
        });
        const applyStarted = new Promise<void>((resolve) => {
          resolveApplyStarted = resolve;
        });
        vi.spyOn(escrowA, 'applyMutation').mockImplementation(async () => {
          resolveApplyStarted();
          await applyGate;
          throw new Error('apply failed');
        });

        const mutation = controller.updateRecoverySecret(
          PASSKEY,
          SECRET_2,
          REGISTERED_EPOCH,
        );
        await applyStarted;

        expect(controller.state.pendingOperation).toStrictEqual(
          expect.objectContaining({
            phase: 'writing',
            receipts: [],
          }),
        );

        releaseApply();
        await expect(mutation).rejects.toBeInstanceOf(IncompleteMutationError);
      });
    });

    it('writes nothing when replicas disagree on version', async () => {
      await withController(async ({ controller, escrowA, escrowB }) => {
        await controller.register(SECRET, IDENTIFIERS);
        escrowB.patchRecord('profile-1', { version: 2 });
        const apply = vi.spyOn(escrowA, 'applyMutation');

        await expect(
          controller.updateRecoverySecret(PASSKEY, SECRET_2, REGISTERED_EPOCH),
        ).rejects.toMatchObject({ code: 'replica_lagging' });

        expect(apply).not.toHaveBeenCalled();
        expect(await controller.getPhase()).toBe('idle');
      });
    });

    it('drops an update with a stale epoch', async () => {
      await withController(async ({ controller }) => {
        await controller.register(SECRET, IDENTIFIERS);
        await expect(
          controller.updateRecoverySecret(PASSKEY, SECRET_2, 0),
        ).rejects.toMatchObject({ code: 'mutation_superseded' });
        expect(await controller.getPhase()).toBe('idle');
        await controller.updateRecoverySecret(
          PASSKEY,
          SECRET_2,
          REGISTERED_EPOCH,
        );
        expect(
          bytesToHex((await recover(controller, PASSKEY)).recoverySecret),
        ).toBe(bytesToHex(SECRET_2));
      });
    });

    it('cannot abort a writing mutation that may have been applied', async () => {
      let now = unixNow();
      await withController(
        { now: (): number => now },
        async ({ controller, escrowA }) => {
          await controller.register(SECRET, IDENTIFIERS);
          escrowA.failNextApplyCount = 1;
          await expect(
            controller.updateRecoverySecret(
              PASSKEY,
              SECRET_2,
              REGISTERED_EPOCH,
            ),
          ).rejects.toBeInstanceOf(IncompleteMutationError);
          expect(await controller.getPhase()).toBe('writing');
          now += 10 * 60;
          await expect(controller.abort()).rejects.toThrow(
            'Cannot abort a mutation that may have been applied',
          );
          expect(await controller.getPhase()).toBe('writing');
        },
      );
    });

    // A device clock ahead of the escrow's can see an approval as expired while
    // a delayed write can still land.
    it('cannot abort a writing mutation after its approval expires locally', async () => {
      await withController(
        async ({ controller, escrowA, escrowB, options }) => {
          await controller.register(SECRET, IDENTIFIERS);
          escrowA.failNextApplyCount = 1;
          escrowB.failNextApplyCount = 1;
          await expect(
            controller.updateRecoverySecret(
              PASSKEY,
              SECRET_2,
              REGISTERED_EPOCH,
            ),
          ).rejects.toBeInstanceOf(IncompleteMutationError);
          const later = new MfaRecoveryController({
            ...options,
            messenger: getMessenger(getRootMessenger(options.authProvider)),
            state: { ...controller.state },
            now: (): number => unixNow() + 400,
          });

          await expect(later.abort()).rejects.toThrow(
            'Cannot abort a mutation that may have been applied',
          );
          expect(await later.getPhase()).toBe('writing');
        },
      );
    });

    it('refuses a new mutation while one is pending', async () => {
      await withController(async ({ controller, escrowA }) => {
        await controller.register(SECRET, IDENTIFIERS);
        escrowA.failNextApplyCount = 1;
        await expect(
          controller.updateRecoverySecret(PASSKEY, SECRET_2, REGISTERED_EPOCH),
        ).rejects.toBeInstanceOf(IncompleteMutationError);
        await expect(
          controller.updateRecoverySecret(PASSKEY, SECRET_2, REGISTERED_EPOCH),
        ).rejects.toThrow(
          'A pending mutation must be resumed or aborted first',
        );
        expect(await controller.getPhase()).toBe('writing');
        await controller.resume();
        expect(await controller.getPhase()).toBe('idle');
      });
    });

    it('writes nothing when a replica is missing the recovery record', async () => {
      await withController(async ({ controller, escrowB }) => {
        await controller.register(SECRET, IDENTIFIERS);
        escrowB.clearRecord('profile-1');
        await expect(
          controller.updateRecoverySecret(PASSKEY, SECRET_2, REGISTERED_EPOCH),
        ).rejects.toMatchObject({ code: 'replica_lagging' });
      });
    });

    it('throws when the supplied epoch is invalid', async () => {
      await withController(async ({ controller }) => {
        await controller.register(SECRET, IDENTIFIERS);
        await expect(
          controller.updateRecoverySecret(PASSKEY, SECRET_2, 1.5),
        ).rejects.toThrow('Invalid epoch');
      });
    });
  });

  describe('getIdentifiers', () => {
    it('returns the enrolled identifiers, epoch and Auth identifiers', async () => {
      await withController(async ({ controller, authProvider }) => {
        await controller.register(SECRET, IDENTIFIERS);
        authProvider.identifiers = [...IDENTIFIERS, OTHER_PASSKEY];
        const authorize = vi.spyOn(authProvider, 'requestMfaApproval');
        expect(await controller.getIdentifiers()).toStrictEqual({
          identifiers: IDENTIFIERS,
          epoch: REGISTERED_EPOCH,
          authIdentifiers: authProvider.identifiers,
        });
        expect(authorize).toHaveBeenCalledExactlyOnceWith({
          requestHash: await hash({ operation: 'getIdentifiers' }),
          audiences: ['stub-audience', 'stub-audience'],
          requireVerification: false,
          includeIdentifiers: true,
          reason: { operation: 'mfa_recovery' },
        });
      });
    });

    it('returns no Auth identifiers when the approval omits them', async () => {
      await withController(async ({ controller, authProvider }) => {
        await controller.register(SECRET, IDENTIFIERS);
        const approve = authProvider.requestMfaApproval.bind(authProvider);
        vi.spyOn(authProvider, 'requestMfaApproval').mockImplementation(
          async (request) => {
            const { identifiers: _identifiers, ...approval } =
              await approve(request);
            return approval;
          },
        );
        expect(await controller.getIdentifiers()).toMatchObject({
          authIdentifiers: [],
        });
      });
    });

    // Callers change Auth identifiers after this read, so a lagging escrow must
    // be repaired first: repair copies identifiers Auth must still approve.
    it('throws when one escrow is behind', async () => {
      await withController(async ({ controller, escrowA, options }) => {
        await controller.register(SECRET, IDENTIFIERS);
        options.authProvider.identifiers = [...IDENTIFIERS, OTHER_PASSKEY];
        escrowA.failNextApplyCount = 1;
        await expect(
          controller.updateIdentifiers(
            PASSKEY,
            [SOCIAL, OTHER_PASSKEY],
            REGISTERED_EPOCH,
          ),
        ).rejects.toBeInstanceOf(IncompleteMutationError);
        await expect(controller.getIdentifiers()).rejects.toMatchObject({
          code: 'replica_lagging',
        });
      });
    });

    it('throws when replicas at the same version disagree', async () => {
      await withController(async ({ controller, escrowA }) => {
        await controller.register(SECRET, IDENTIFIERS);
        vi.spyOn(escrowA, 'getIdentifiers').mockResolvedValue({
          identifiers: [SOCIAL, OTHER_PASSKEY],
          version: REGISTERED_EPOCH,
        });
        await expect(controller.getIdentifiers()).rejects.toMatchObject({
          code: 'replica_corruption',
        });
      });
    });

    it('returns epoch 0 before registration', async () => {
      await withController(async ({ controller }) => {
        expect(await controller.getIdentifiers()).toStrictEqual({
          identifiers: [],
          epoch: 0,
          authIdentifiers: IDENTIFIERS,
        });
      });
    });

    it('propagates an escrow read failure without pinging', async () => {
      await withController(async ({ controller, escrowB }) => {
        await controller.register(SECRET, IDENTIFIERS);
        const ping = vi.spyOn(escrowB, 'isAvailable');
        const error = new Error('Read failed');
        vi.spyOn(escrowB, 'getIdentifiers').mockRejectedValueOnce(error);

        await expect(controller.getIdentifiers()).rejects.toBe(error);

        expect(ping).not.toHaveBeenCalled();
      });
    });
  });

  describe('updateIdentifiers', () => {
    it('replaces the identifier set', async () => {
      await withController(async ({ controller }) => {
        await controller.register(SECRET, IDENTIFIERS);
        await controller.updateIdentifiers(
          PASSKEY,
          [SOCIAL, PASSKEY],
          REGISTERED_EPOCH,
        );
        const recovered = await recover(controller, SOCIAL);
        expect(bytesToHex(recovered.recoverySecret)).toBe(bytesToHex(SECRET));
      });
    });

    it('rejects an empty identifier list', async () => {
      await withController(async ({ controller }) => {
        await controller.register(SECRET, IDENTIFIERS);
        await expect(
          controller.updateIdentifiers(PASSKEY, [], REGISTERED_EPOCH),
        ).rejects.toThrow('Requires at least 2 identifiers');
      });
    });

    it('rejects an identifier no user device saw', async () => {
      await withController(async ({ controller }) => {
        await controller.register(SECRET, IDENTIFIERS);
        await expect(
          controller.updateIdentifiers(
            PASSKEY,
            [PASSKEY, { ...SOCIAL, value: 'attacker' }],
            REGISTERED_EPOCH,
          ),
        ).rejects.toMatchObject({ code: 'untrusted_identifier' });
      });
    });
  });

  describe('Auth identifiers', () => {
    it('requests Auth identifiers with every approval', async () => {
      await withController(async ({ controller, authProvider }) => {
        const authorize = vi.spyOn(authProvider, 'requestMfaApproval');
        await controller.register(SECRET, IDENTIFIERS);
        await controller.getIdentifiers();
        await recover(controller, PASSKEY);
        expect(authorize).toHaveBeenCalledTimes(4);
        for (const [request] of authorize.mock.calls) {
          expect(request.includeIdentifiers).toBe(true);
        }
      });
    });

    it('binds mutations to the canonical profile id', async () => {
      await withController(async ({ controller, authProvider, escrowA }) => {
        authProvider.profileId = 'canonical-profile';
        const refresh = vi.spyOn(authProvider, 'refreshCanonicalProfileId');
        const apply = vi.spyOn(escrowA, 'applyMutation');
        await controller.register(SECRET, IDENTIFIERS);
        expect(refresh).toHaveBeenCalledOnce();
        expect(apply.mock.calls[0][0].profileId).toBe('canonical-profile');
      });
    });

    it('sends the caller identifiers with all Auth-approved identifiers', async () => {
      await withController(async ({ controller, authProvider, escrowA }) => {
        authProvider.identifiers = [SOCIAL, OTHER_PASSKEY, PASSKEY];
        const authorize = vi.spyOn(authProvider, 'requestMfaApproval');
        const apply = vi.spyOn(escrowA, 'applyMutation');
        await controller.register(SECRET, IDENTIFIERS);
        expect(authorize).toHaveBeenLastCalledWith({
          requestHash: apply.mock.calls[0][0].requestHash,
          audiences: ['stub-audience', 'stub-audience'],
          requireVerification: true,
          includeIdentifiers: true,
          reason: { operation: 'mfa_recovery' },
        });
        expect(apply.mock.calls[0][3]).toMatchObject({
          identifiers: IDENTIFIERS,
        });
        expect(apply.mock.calls[0][4]).toStrictEqual(authProvider.identifiers);
      });
    });

    it.each([
      ['an identifier Auth did not approve', [SOCIAL, OTHER_PASSKEY]],
      [
        'a stale passkey verifier',
        [{ ...PASSKEY, verifier: { publicKey: 'rotated' } }, SOCIAL],
      ],
    ])(
      'rejects %s before writing, leaving the mutation abortable',
      async (_name, approved) => {
        await withController(async ({ controller, authProvider, escrowA }) => {
          authProvider.identifiers = approved;
          const apply = vi.spyOn(escrowA, 'applyMutation');
          await expect(
            controller.register(SECRET, IDENTIFIERS),
          ).rejects.toMatchObject({ code: 'invalid_pending_operation' });
          expect(apply).not.toHaveBeenCalled();
          expect(await controller.getPhase()).toBe('authorizing');
          await controller.abort();
          expect(await controller.getPhase()).toBe('idle');
        });
      },
    );
  });

  describe('SIWE identifiers', () => {
    const LOWERCASE_WALLET = { ...WALLET, value: WALLET.value.toLowerCase() };
    it.each([
      [
        'only address casing variants',
        [WALLET, LOWERCASE_WALLET],
        'too_few_identifiers',
      ],
      [
        'address casing duplicates',
        [PASSKEY, WALLET, LOWERCASE_WALLET],
        'duplicate_identifier',
      ],
      [
        'a malformed address',
        [PASSKEY, { ...WALLET, value: '0x1234' }],
        'invalid_identifier',
      ],
      ...['example.com/login', 'example .com'].map((domain) => [
        `the domain ${domain}`,
        [
          PASSKEY,
          {
            ...WALLET,
            namespace: `${domain}:1`,
            verifier: { domain, chainId: 1 },
          },
        ],
        'invalid_identifier',
      ]),
      [
        'more than 16 identifiers',
        Array.from({ length: 17 }, (_, index) => ({
          ...SOCIAL,
          value: `user-${index}`,
        })),
        'too_many_identifiers',
      ],
    ] as [string, Identifier[], string][])(
      'rejects %s before authorization',
      async (_, identifiers, code) => {
        await withController(async ({ controller, authProvider, options }) => {
          const authorize = vi.spyOn(authProvider, 'requestMfaApproval');
          const login = vi.spyOn(
            options.identifierAuthProvider,
            'getKeyBoundIdentifierLogin',
          );

          await expect(
            controller.register(SECRET, identifiers),
          ).rejects.toMatchObject({ code });
          await expect(
            controller.updateIdentifiers(
              PASSKEY,
              identifiers,
              REGISTERED_EPOCH,
            ),
          ).rejects.toMatchObject({ code });
          expect(authorize).not.toHaveBeenCalled();
          expect(login).not.toHaveBeenCalled();
          expect(controller.state.pendingOperation).toBeNull();
        });
      },
    );

    it('proves each SIWE identifier at register', async () => {
      await withController(async ({ controller, escrowA }) => {
        const apply = vi.spyOn(escrowA, 'applyMutation');
        await controller.register(SECRET, [PASSKEY, WALLET]);
        expect(
          apply.mock.calls[0][2].map(({ token }) => token.identifier),
        ).toStrictEqual([WALLET]);
      });
    });

    it('proves an added SIWE identifier with the enrolled identifier on one challenge', async () => {
      await withController(async ({ controller, escrowA }) => {
        await controller.register(SECRET, IDENTIFIERS);
        const apply = vi.spyOn(escrowA, 'applyMutation');
        await controller.updateIdentifiers(
          PASSKEY,
          [SOCIAL, WALLET],
          REGISTERED_EPOCH,
        );
        const authorizations = apply.mock.calls[0][2];
        expect(
          authorizations.map(({ token }) => token.identifier),
        ).toStrictEqual([PASSKEY, WALLET]);
        expect(
          new Set(authorizations.map(({ proof }) => proof.challengeId)).size,
        ).toBe(1);
      });
    });

    it('reads each escrow for the version check and new SIWE identifiers without pinging', async () => {
      await withController(async ({ controller, escrowA }) => {
        await controller.register(SECRET, IDENTIFIERS);
        const ping = vi.spyOn(escrowA, 'isAvailable');
        const read = vi.spyOn(escrowA, 'getIdentifiers');
        await controller.updateIdentifiers(
          PASSKEY,
          [SOCIAL, WALLET],
          REGISTERED_EPOCH,
        );
        // One version check before approval, one before the write.
        expect(read).toHaveBeenCalledTimes(2);
        expect(ping).not.toHaveBeenCalled();
      });
    });

    it('propagates the pre-write read error without pinging or writing', async () => {
      await withController(async ({ controller, escrowA }) => {
        const ping = vi.spyOn(escrowA, 'isAvailable');
        const read = escrowA.getIdentifiers.bind(escrowA);
        const error = new MfaRecoveryError(
          'Read failed',
          'escrow_request_failed',
        );
        vi.spyOn(escrowA, 'getIdentifiers')
          .mockImplementationOnce(read)
          .mockRejectedValueOnce(error);
        const apply = vi.spyOn(escrowA, 'applyMutation');

        await expect(controller.register(SECRET, IDENTIFIERS)).rejects.toBe(
          error,
        );

        expect(ping).not.toHaveBeenCalled();
        expect(apply).not.toHaveBeenCalled();
      });
    });

    it('does not prove an enrolled SIWE identifier in another address case', async () => {
      await withController(async ({ controller, escrowA }) => {
        await controller.register(SECRET, [PASSKEY, WALLET]);
        const apply = vi.spyOn(escrowA, 'applyMutation');
        await controller.updateIdentifiers(
          PASSKEY,
          [SOCIAL, { ...WALLET, value: WALLET.value.toLowerCase() }],
          REGISTERED_EPOCH,
        );
        expect(
          apply.mock.calls[0][2].map(({ token }) => token.identifier),
        ).toStrictEqual([PASSKEY]);
      });
    });

    it('reads the receipt of an escrow that already applied the mutation', async () => {
      await withController(async ({ controller, escrowA }) => {
        await controller.register(SECRET, IDENTIFIERS);
        escrowA.invalidReceipts = true;
        await expect(
          controller.updateIdentifiers(
            PASSKEY,
            [SOCIAL, WALLET],
            REGISTERED_EPOCH,
          ),
        ).rejects.toThrow('Invalid mutation receipt');
        escrowA.invalidReceipts = false;
        const apply = vi.spyOn(escrowA, 'applyMutation');
        await controller.resume();
        expect(apply).not.toHaveBeenCalled();
        expect(await controller.getPhase()).toBe('idle');
      });
    });

    it('clears a superseded mutation without identifier proofs', async () => {
      await withController(
        async ({ controller, escrowA, escrowB, options }) => {
          await controller.register(SECRET, IDENTIFIERS);
          escrowA.failNextApplyCount = 1;
          escrowB.failNextApplyCount = 1;
          await expect(
            controller.updateIdentifiers(
              PASSKEY,
              [SOCIAL, WALLET],
              REGISTERED_EPOCH,
            ),
          ).rejects.toBeInstanceOf(IncompleteMutationError);
          escrowA.patchRecord('profile-1', { version: 2 });
          const getToken = vi.spyOn(
            options.identifierAuthProvider,
            'getKeyBoundIdentifierLogin',
          );

          await expect(controller.resume()).rejects.toMatchObject({
            code: 'mutation_superseded',
          });

          expect(getToken).not.toHaveBeenCalled();
          expect(await controller.getPhase()).toBe('idle');
        },
      );
    });

    it('clears a superseded acknowledged mutation without identifier proofs', async () => {
      await withController(async ({ controller, escrowB, options }) => {
        await controller.register(SECRET, IDENTIFIERS);
        escrowB.failNextApplyCount = 1;
        await expect(
          controller.updateIdentifiers(
            PASSKEY,
            [SOCIAL, WALLET],
            REGISTERED_EPOCH,
          ),
        ).rejects.toBeInstanceOf(IncompleteMutationError);
        escrowB.patchRecord('profile-1', { version: 2 });
        const getToken = vi.spyOn(
          options.identifierAuthProvider,
          'getKeyBoundIdentifierLogin',
        );

        await expect(controller.resume()).rejects.toMatchObject({
          code: 'mutation_superseded',
        });

        expect(getToken).not.toHaveBeenCalled();
        expect(await controller.getPhase()).toBe('idle');
      });
    });
  });

  describe('resume with an identifier', () => {
    it('finishes a pending mutation without repairing replicas', async () => {
      await withController(async ({ controller, escrowA, escrowB }) => {
        await controller.register(SECRET, IDENTIFIERS);
        escrowA.failNextApplyCount = 1;
        await expect(
          controller.updateRecoverySecret(PASSKEY, SECRET_2, REGISTERED_EPOCH),
        ).rejects.toBeInstanceOf(IncompleteMutationError);
        const read = vi.spyOn(escrowB, 'getIdentifiers');

        await controller.resume(PASSKEY);

        expect(read).not.toHaveBeenCalled();
        expect(await controller.getPhase()).toBe('idle');
        expect(await escrowA.getRecoveryMetadata('profile-1')).toMatchObject({
          version: 2,
        });
      });
    });

    it('finishes a pending update with another enrolled identifier', async () => {
      await withController(
        async ({ controller, escrowA, escrowB, options }) => {
          await controller.register(SECRET, IDENTIFIERS);
          escrowA.failNextApplyCount = 1;
          escrowB.failNextApplyCount = 1;
          await expect(
            controller.updateRecoverySecret(
              PASSKEY,
              SECRET_2,
              REGISTERED_EPOCH,
            ),
          ).rejects.toBeInstanceOf(IncompleteMutationError);
          const getToken = vi
            .spyOn(options.identifierAuthProvider, 'getKeyBoundIdentifierLogin')
            .mockRejectedValueOnce(new Error('passkey lost'));
          await expect(controller.resume()).rejects.toThrow('passkey lost');
          escrowB.failNextApplyCount = 1;

          await expect(controller.resume(SOCIAL)).rejects.toBeInstanceOf(
            IncompleteMutationError,
          );
          getToken.mockClear();
          await controller.resume();

          expect(getToken).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ identifier: SOCIAL }),
          );
          expect(await controller.getPhase()).toBe('idle');
          const recovered = await recover(controller, SOCIAL);
          expect(bytesToHex(recovered.recoverySecret)).toBe(
            bytesToHex(SECRET_2),
          );
        },
      );
    });

    it('keeps the saved identifier when the other is not enrolled', async () => {
      await withController(async ({ controller, escrowA, escrowB }) => {
        await controller.register(SECRET, IDENTIFIERS);
        escrowA.failNextApplyCount = 1;
        escrowB.failNextApplyCount = 1;
        await expect(
          controller.updateRecoverySecret(PASSKEY, SECRET_2, REGISTERED_EPOCH),
        ).rejects.toBeInstanceOf(IncompleteMutationError);
        const apply = vi.spyOn(escrowA, 'applyMutation');

        await expect(controller.resume(OTHER_PASSKEY)).rejects.toMatchObject({
          code: 'identifier_not_enrolled',
        });

        expect(apply).not.toHaveBeenCalled();
        expect(await controller.getPhase()).toBe('writing');
        await controller.resume();
        expect(await controller.getPhase()).toBe('idle');
      });
    });

    it('ignores the identifier for a pending register', async () => {
      await withController(async ({ controller, escrowA, options }) => {
        escrowA.failNextApplyCount = 1;
        await expect(
          controller.register(SECRET, IDENTIFIERS),
        ).rejects.toBeInstanceOf(IncompleteMutationError);
        const getToken = vi.spyOn(
          options.identifierAuthProvider,
          'getKeyBoundIdentifierLogin',
        );

        await controller.resume(PASSKEY);

        expect(getToken).not.toHaveBeenCalled();
        expect(await controller.getPhase()).toBe('idle');
      });
    });

    it('leaves lagging escrows alone without an identifier', async () => {
      await withController(async ({ controller, escrowA, options }) => {
        await controller.register(SECRET, IDENTIFIERS);
        escrowA.failNextApplyCount = 1;
        await expect(
          controller.updateRecoverySecret(PASSKEY, SECRET_2, REGISTERED_EPOCH),
        ).rejects.toBeInstanceOf(IncompleteMutationError);
        const restarted = restartWithoutPending(controller, options);

        await restarted.resume();

        expect(await escrowA.getRecoveryMetadata('profile-1')).toMatchObject({
          version: 1,
        });
      });
    });

    it('copies a missed identifier update to the lagging escrow', async () => {
      await withController(
        async ({ controller, authProvider, escrowA, escrowB, options }) => {
          const identifiers = [...IDENTIFIERS, OTHER_PASSKEY];
          await controller.register(SECRET, IDENTIFIERS);
          authProvider.identifiers = identifiers;
          escrowA.failNextApplyCount = 1;
          await expect(
            controller.updateIdentifiers(
              PASSKEY,
              identifiers,
              REGISTERED_EPOCH,
            ),
          ).rejects.toBeInstanceOf(IncompleteMutationError);
          const restarted = restartWithoutPending(controller, options);
          await expect(
            restarted.updateRecoverySecret(PASSKEY, SECRET_2, 2),
          ).rejects.toMatchObject({ code: 'replica_lagging' });
          const applyB = vi.spyOn(escrowB, 'applyMutation');

          await restarted.resume(PASSKEY);

          expect(applyB).not.toHaveBeenCalled();
          expect(await escrowA.getRecoveryMetadata('profile-1')).toMatchObject({
            version: 2,
          });
          expect((await restarted.getIdentifiers()).identifiers).toStrictEqual(
            identifiers,
          );
          await restarted.updateRecoverySecret(PASSKEY, SECRET_2, 2);
        },
      );
    });

    it('refuses to repair with an identifier the lagging escrow lacks', async () => {
      await withController(
        async ({ controller, authProvider, escrowA, options }) => {
          const identifiers = [...IDENTIFIERS, OTHER_PASSKEY];
          await controller.register(SECRET, IDENTIFIERS);
          authProvider.identifiers = identifiers;
          escrowA.failNextApplyCount = 1;
          await expect(
            controller.updateIdentifiers(
              PASSKEY,
              identifiers,
              REGISTERED_EPOCH,
            ),
          ).rejects.toBeInstanceOf(IncompleteMutationError);
          const restarted = restartWithoutPending(controller, options);
          const authorize = vi.spyOn(authProvider, 'requestMfaApproval');

          await expect(restarted.resume(OTHER_PASSKEY)).rejects.toMatchObject({
            code: 'identifier_not_enrolled',
          });

          expect(authorize).not.toHaveBeenCalledWith(
            expect.objectContaining({ requireVerification: true }),
          );
          expect(await restarted.getPhase()).toBe('idle');
          await restarted.resume(PASSKEY);
        },
      );
    });

    it('copies a missed secret update to the lagging escrow', async () => {
      await withController(
        async ({ controller, escrowA, escrowB, options }) => {
          await controller.register(SECRET, IDENTIFIERS);
          escrowA.failNextApplyCount = 1;
          await expect(
            controller.updateRecoverySecret(
              PASSKEY,
              SECRET_2,
              REGISTERED_EPOCH,
            ),
          ).rejects.toBeInstanceOf(IncompleteMutationError);
          const restarted = restartWithoutPending(controller, options);

          await restarted.resume(PASSKEY);

          escrowB.available = false;
          const recovered = await recover(restarted, PASSKEY);
          expect(bytesToHex(recovered.recoverySecret)).toBe(
            bytesToHex(SECRET_2),
          );
          expect(recovered.epoch).toBe(2);
        },
      );
    });

    it('registers an escrow that missed the registration', async () => {
      await withController(
        async ({ controller, escrowA, escrowB, options }) => {
          escrowA.failNextApplyCount = 1;
          await expect(
            controller.register(SECRET, IDENTIFIERS),
          ).rejects.toBeInstanceOf(IncompleteMutationError);
          const restarted = restartWithoutPending(controller, options);

          await restarted.resume(PASSKEY);

          escrowB.available = false;
          const recovered = await recover(restarted, PASSKEY);
          expect(bytesToHex(recovered.recoverySecret)).toBe(bytesToHex(SECRET));
          expect(recovered.epoch).toBe(1);
        },
      );
    });

    it('writes nothing when escrows agree', async () => {
      await withController(async ({ controller, escrowA, escrowB }) => {
        await controller.register(SECRET, IDENTIFIERS);
        const applyA = vi.spyOn(escrowA, 'applyMutation');
        const applyB = vi.spyOn(escrowB, 'applyMutation');

        await controller.resume(PASSKEY);

        expect(applyA).not.toHaveBeenCalled();
        expect(applyB).not.toHaveBeenCalled();
      });
    });

    it('refuses escrows more than one version apart', async () => {
      await withController(async ({ controller, escrowB }) => {
        await controller.register(SECRET, IDENTIFIERS);
        escrowB.patchRecord('profile-1', { version: 3 });

        await expect(controller.resume(PASSKEY)).rejects.toMatchObject({
          code: 'replica_corruption',
        });
      });
    });

    it('refuses to repair when the highest escrows disagree on identifiers', async () => {
      await withController(async ({ escrowA, escrowB, options }) => {
        const escrowC = new StubEscrowProvider(
          'escrow-c',
          await generateWrapKey(),
          await generateSigningKey(),
        );
        const controller = new MfaRecoveryController({
          ...options,
          messenger: getMessenger(getRootMessenger(options.authProvider)),
          escrows: [escrowA, escrowB, escrowC],
        });
        await controller.register(SECRET, IDENTIFIERS);
        escrowA.patchRecord('profile-1', { version: 2 });
        escrowB.patchRecord('profile-1', {
          version: 2,
          identifiers: [PASSKEY, OTHER_PASSKEY],
        });
        const apply = vi.spyOn(escrowC, 'applyMutation');

        await expect(controller.resume(PASSKEY)).rejects.toMatchObject({
          code: 'replica_corruption',
        });
        expect(apply).not.toHaveBeenCalled();
      });
    });

    it('writes nothing when the highest escrow cannot be read', async () => {
      await withController(
        async ({ controller, escrowA, escrowB, options }) => {
          await controller.register(SECRET, IDENTIFIERS);
          escrowA.failNextApplyCount = 1;
          await expect(
            controller.updateRecoverySecret(
              PASSKEY,
              SECRET_2,
              REGISTERED_EPOCH,
            ),
          ).rejects.toBeInstanceOf(IncompleteMutationError);
          const restarted = restartWithoutPending(controller, options);
          escrowB.failGetSecret = true;

          await expect(restarted.resume(PASSKEY)).rejects.toMatchObject({
            code: 'read_failed',
          });
          expect(await escrowA.getRecoveryMetadata('profile-1')).toMatchObject({
            version: 1,
          });
        },
      );
    });
  });

  describe('resume and abort', () => {
    it('resumes a persisted writing mutation after a replica failure', async () => {
      await withController(async ({ controller, escrowA }) => {
        await controller.register(SECRET, IDENTIFIERS);
        escrowA.failNextApplyCount = 1;
        await expect(
          controller.updateRecoverySecret(PASSKEY, SECRET_2, REGISTERED_EPOCH),
        ).rejects.toBeInstanceOf(IncompleteMutationError);
        expect(await controller.getPhase()).toBe('writing');

        await controller.resume();
        expect(await controller.getPhase()).toBe('idle');
        const recovered = await recover(controller, PASSKEY);
        expect(bytesToHex(recovered.recoverySecret)).toBe(bytesToHex(SECRET_2));
      });
    });

    it('clears a persisted writing mutation that every escrow rejects', async () => {
      await withController(async ({ controller, escrowA, escrowB }) => {
        await controller.register(SECRET, IDENTIFIERS);
        escrowA.failNextApplyCount = 1;
        escrowB.failNextApplyCount = 1;
        await expect(
          controller.updateRecoverySecret(PASSKEY, SECRET_2, REGISTERED_EPOCH),
        ).rejects.toBeInstanceOf(IncompleteMutationError);
        for (const escrow of [escrowA, escrowB]) {
          vi.spyOn(escrow, 'applyMutation').mockRejectedValueOnce(
            new MutationRejectedError('denied'),
          );
        }

        await expect(controller.resume()).rejects.toBeInstanceOf(
          MutationRejectedError,
        );
        expect(await controller.getPhase()).toBe('idle');
        await controller.updateRecoverySecret(
          PASSKEY,
          SECRET_2,
          REGISTERED_EPOCH,
        );
        expect(await controller.getPhase()).toBe('idle');
      });
    });

    describe('when the approval expires and Auth drops a payload identifier', () => {
      const writeThenRemoveFromAuth = async ({
        controller,
        escrowB,
        options,
      }: Parameters<
        WithControllerCallback<unknown>
      >[0]): Promise<MfaRecoveryController> => {
        await controller.register(SECRET, IDENTIFIERS);
        options.authProvider.identifiers = [...IDENTIFIERS, OTHER_PASSKEY];
        escrowB.failNextApplyCount = 1;
        await expect(
          controller.updateIdentifiers(
            PASSKEY,
            [...IDENTIFIERS, OTHER_PASSKEY],
            REGISTERED_EPOCH,
          ),
        ).rejects.toBeInstanceOf(IncompleteMutationError);
        options.authProvider.identifiers = IDENTIFIERS;
        return new MfaRecoveryController({
          ...options,
          messenger: getMessenger(getRootMessenger(options.authProvider)),
          state: { ...controller.state },
          now: (): number => unixNow() + 600,
        });
      };

      it('clears the mutation without 2FA once every remaining escrow moved', async () => {
        await withController(async (args) => {
          const later = await writeThenRemoveFromAuth(args);
          args.escrowB.patchRecord('profile-1', { version: 3 });
          const apply = vi.spyOn(args.escrowB, 'applyMutation');
          const auth = vi.spyOn(args.authProvider, 'requestMfaApproval');

          await expect(later.resume()).rejects.toMatchObject({
            code: 'mutation_superseded',
          });

          expect(apply).not.toHaveBeenCalled();
          expect(auth).toHaveBeenCalledTimes(1);
          expect(auth.mock.calls[0][0].requireVerification).toBe(false);
          expect(await later.getPhase()).toBe('idle');
        });
      });

      it('keeps the mutation when signed in to another profile', async () => {
        await withController(async (args) => {
          const later = await writeThenRemoveFromAuth(args);
          args.authProvider.profileId = 'profile-2';

          await expect(later.resume()).rejects.toThrow(
            'Pending mutation is for another profile',
          );

          expect(await later.getPhase()).toBe('writing');
        });
      });

      it('clears the mutation when no escrow applied it', async () => {
        await withController(
          async ({ controller, escrowA, escrowB, options }) => {
            await controller.register(SECRET, IDENTIFIERS);
            options.authProvider.identifiers = [...IDENTIFIERS, OTHER_PASSKEY];
            escrowA.failNextApplyCount = 1;
            escrowB.failNextApplyCount = 1;
            await expect(
              controller.updateIdentifiers(
                PASSKEY,
                [...IDENTIFIERS, OTHER_PASSKEY],
                REGISTERED_EPOCH,
              ),
            ).rejects.toBeInstanceOf(IncompleteMutationError);
            options.authProvider.identifiers = IDENTIFIERS;
            const later = new MfaRecoveryController({
              ...options,
              messenger: getMessenger(getRootMessenger(options.authProvider)),
              state: { ...controller.state },
              now: (): number => unixNow() + 600,
            });

            await expect(later.resume()).rejects.toBeInstanceOf(
              MutationRejectedError,
            );

            expect(await later.getPhase()).toBe('idle');
            const { identifiers } = await later.getIdentifiers();
            expect(identifiers).toStrictEqual(IDENTIFIERS);
          },
        );
      });

      it('keeps an unapplied mutation when renewing its approval fails', async () => {
        let now = unixNow();
        await withController(
          { now: (): number => now },
          async ({ controller, authProvider, escrowA, escrowB }) => {
            await controller.register(SECRET, IDENTIFIERS);
            escrowA.failNextApplyCount = 1;
            escrowB.failNextApplyCount = 1;
            await expect(
              controller.updateRecoverySecret(
                PASSKEY,
                SECRET_2,
                REGISTERED_EPOCH,
              ),
            ).rejects.toBeInstanceOf(IncompleteMutationError);
            now += 400;
            const authorize =
              authProvider.requestMfaApproval.bind(authProvider);
            vi.spyOn(authProvider, 'requestMfaApproval')
              .mockImplementationOnce(authorize)
              .mockRejectedValueOnce(new Error('step up required'));

            await expect(controller.resume()).rejects.toThrow(
              'step up required',
            );

            expect(await controller.getPhase()).toBe('writing');
          },
        );
      });

      it('keeps the mutation while an escrow can still apply it', async () => {
        await withController(async (args) => {
          const later = await writeThenRemoveFromAuth(args);

          await expect(later.resume()).rejects.toThrow(
            'Invalid pending operation',
          );

          expect(await later.getPhase()).toBe('writing');
        });
      });
    });

    it('repairs only the missing replica when an acknowledged replica is offline', async () => {
      await withController(async ({ controller, escrowA, escrowB }) => {
        await controller.register(SECRET, IDENTIFIERS);
        escrowA.failNextApplyCount = 1;
        await expect(
          controller.updateRecoverySecret(PASSKEY, SECRET_2, REGISTERED_EPOCH),
        ).rejects.toBeInstanceOf(IncompleteMutationError);

        escrowB.available = false;

        await controller.resume();

        expect(await controller.getPhase()).toBe('idle');
        expect(
          bytesToHex((await recover(controller, PASSKEY)).recoverySecret),
        ).toBe(bytesToHex(SECRET_2));
      });
    });

    it('clears a fully acknowledged mutation without checking escrow availability', async () => {
      await withController(async ({ controller, escrowA, escrowB }) => {
        await controller.register(SECRET, IDENTIFIERS);
        const pending = await getValidWritingPending([escrowA, escrowB]);
        pending.receipts = await Promise.all(
          [escrowA, escrowB].map(async (escrow) =>
            escrow.createReceipt(pending.mutation),
          ),
        );
        const availabilityA = vi.spyOn(escrowA, 'isAvailable');
        const availabilityB = vi.spyOn(escrowB, 'isAvailable');
        availabilityA.mockClear();
        availabilityB.mockClear();
        escrowA.available = false;
        escrowB.available = false;

        const resumed = new MfaRecoveryController({
          ...getOptions(escrowA, escrowB),
          state: { pendingOperation: pending },
        });

        await resumed.resume();

        expect(await resumed.getPhase()).toBe('idle');
        expect(availabilityA).not.toHaveBeenCalled();
        expect(availabilityB).not.toHaveBeenCalled();
      });
    });

    it('aborts a writing mutation no escrow applied once its approval expires', async () => {
      let now = unixNow();
      await withController(
        { now: (): number => now },
        async ({ controller, escrowA, escrowB }) => {
          await controller.register(SECRET, IDENTIFIERS);
          escrowA.failNextApplyCount = 1;
          escrowB.failNextApplyCount = 1;
          await expect(
            controller.updateRecoverySecret(
              PASSKEY,
              SECRET_2,
              REGISTERED_EPOCH,
            ),
          ).rejects.toBeInstanceOf(IncompleteMutationError);
          await expect(controller.abort()).rejects.toThrow(
            'Cannot abort a mutation that may have been applied',
          );

          now += 10 * 60;
          vi.spyOn(escrowB, 'getIdentifiers').mockRejectedValueOnce(
            new Error('offline'),
          );
          await expect(controller.abort()).rejects.toThrow(
            'Cannot abort a mutation that may have been applied',
          );
          await controller.abort();

          expect(await controller.getPhase()).toBe('idle');
        },
      );
    });

    it('keeps an expired writing mutation when signed in to another profile', async () => {
      let now = unixNow();
      await withController(
        { now: (): number => now },
        async ({ controller, authProvider, escrowA, escrowB }) => {
          await controller.register(SECRET, IDENTIFIERS);
          escrowA.failNextApplyCount = 1;
          escrowB.failNextApplyCount = 1;
          await expect(
            controller.updateRecoverySecret(
              PASSKEY,
              SECRET_2,
              REGISTERED_EPOCH,
            ),
          ).rejects.toBeInstanceOf(IncompleteMutationError);
          authProvider.profileId = 'profile-2';

          now += 10 * 60;
          await expect(controller.abort()).rejects.toMatchObject({
            code: 'invalid_pending_operation',
          });

          expect(await controller.getPhase()).toBe('writing');
        },
      );
    });

    it('keeps an expired writing mutation when the read-only retry fails', async () => {
      let now = unixNow();
      await withController(
        { now: () => now },
        async ({ controller, escrowA }) => {
          await controller.register(SECRET, IDENTIFIERS);
          escrowA.failNextApplyCount = 1;
          await expect(
            controller.updateRecoverySecret(
              PASSKEY,
              SECRET_2,
              REGISTERED_EPOCH,
            ),
          ).rejects.toBeInstanceOf(IncompleteMutationError);
          now += 301;
          const ping = vi.spyOn(escrowA, 'isAvailable');
          vi.spyOn(escrowA, 'getIdentifiers').mockRejectedValueOnce(
            new Error('Read-only retry failed'),
          );

          await expect(controller.resume()).rejects.toThrow(
            'Read-only retry failed',
          );

          expect(ping).not.toHaveBeenCalled();
          expect(await controller.getPhase()).toBe('writing');
        },
      );
    });

    it('clears instead of resuming a writing mutation no escrow applied once its approval expires', async () => {
      let now = unixNow();
      await withController(
        { now: (): number => now },
        async ({ controller, authProvider, escrowA, escrowB }) => {
          await controller.register(SECRET, IDENTIFIERS);
          escrowA.failNextApplyCount = 1;
          escrowB.failNextApplyCount = 1;
          await expect(
            controller.updateRecoverySecret(
              PASSKEY,
              SECRET_2,
              REGISTERED_EPOCH,
            ),
          ).rejects.toBeInstanceOf(IncompleteMutationError);
          const authorize = vi.spyOn(authProvider, 'requestMfaApproval');

          now += 10 * 60;
          await expect(controller.resume()).rejects.toBeInstanceOf(
            MutationRejectedError,
          );

          expect(await controller.getPhase()).toBe('idle');
          expect(authorize).not.toHaveBeenCalledWith(
            expect.objectContaining({ requireVerification: true }),
          );
        },
      );
    });

    it('aborts a writing register no escrow applied once its approval expires', async () => {
      let now = unixNow();
      await withController(
        { now: (): number => now },
        async ({ controller, escrowA, escrowB }) => {
          escrowA.failNextApplyCount = 1;
          escrowB.failNextApplyCount = 1;
          await expect(
            controller.register(SECRET, IDENTIFIERS),
          ).rejects.toBeInstanceOf(IncompleteMutationError);
          // Escrows read a missing record as version 0.
          for (const escrow of [escrowA, escrowB]) {
            vi.spyOn(escrow, 'getIdentifiers').mockResolvedValue({
              identifiers: [],
              version: 0,
            });
          }

          now += 10 * 60;
          await controller.abort();

          expect(await controller.getPhase()).toBe('idle');
        },
      );
    });

    it('aborts an authorizing mutation and refuses to abort writing', async () => {
      await withController(async ({ options }) => {
        const validPending = await getValidWritingPending(options.escrows);
        const authorizing: PendingOperation = {
          phase: 'authorizing',
          mutation: validPending.mutation,
          payload: validPending.payload,
          identifier: validPending.identifier,
        };
        const authorizingMessenger = getMessenger(
          getRootMessenger(options.authProvider),
        );
        const idleController = new MfaRecoveryController({
          ...options,
          messenger: authorizingMessenger,
          state: { pendingOperation: authorizing },
        });
        expect(await idleController.getPhase()).toBe('authorizing');
        await idleController.abort();
        expect(await idleController.getPhase()).toBe('idle');

        const writing: PendingOperation = {
          ...validPending,
          receipts: [
            {
              mutationId: validPending.mutation.id,
              requestHash: validPending.mutation.requestHash,
              escrowId: 'escrow-a',
              version: validPending.mutation.newVersion,
              receiptKeyId: '0xreceipt',
              signature: '0xsignature',
            },
          ],
        };
        const writingMessenger = getMessenger(
          getRootMessenger(options.authProvider),
        );
        const writingController = new MfaRecoveryController({
          ...options,
          messenger: writingMessenger,
          state: { pendingOperation: writing },
        });
        await expect(writingController.abort()).rejects.toThrow(
          'Cannot abort a mutation that may have been applied',
        );
        expect(await writingController.getPhase()).toBe('writing');
      });
    });

    it('resumes an authorizing mutation', async () => {
      await withController(async ({ controller, authProvider }) => {
        const authorize = authProvider.requestMfaApproval.bind(authProvider);
        vi.spyOn(authProvider, 'requestMfaApproval')
          .mockImplementationOnce(authorize)
          .mockRejectedValueOnce(new Error('auth down'));
        await expect(controller.register(SECRET, IDENTIFIERS)).rejects.toThrow(
          'auth down',
        );
        expect(await controller.getPhase()).toBe('authorizing');

        await controller.resume();

        expect(await controller.getPhase()).toBe('idle');
        expect(
          bytesToHex((await recover(controller, PASSKEY)).recoverySecret),
        ).toBe(bytesToHex(SECRET));
      });
    });

    it('clears an authorizing mutation whose recovery secret was not kept', async () => {
      await withController(async ({ controller, authProvider, options }) => {
        const authorize = authProvider.requestMfaApproval.bind(authProvider);
        vi.spyOn(authProvider, 'requestMfaApproval')
          .mockImplementationOnce(authorize)
          .mockRejectedValueOnce(new Error('auth down'));
        await expect(controller.register(SECRET, IDENTIFIERS)).rejects.toThrow(
          'auth down',
        );
        const restarted = new MfaRecoveryController({
          ...options,
          messenger: getMessenger(getRootMessenger(options.authProvider)),
          state: { ...controller.state },
        });
        const auth = vi.spyOn(authProvider, 'requestMfaApproval');
        auth.mockClear();

        await expect(restarted.resume(PASSKEY)).rejects.toBeInstanceOf(
          MutationRejectedError,
        );

        expect(auth).not.toHaveBeenCalled();
        expect(await restarted.getPhase()).toBe('idle');
        await restarted.register(SECRET, IDENTIFIERS);
      });
    });

    it('resumes a persisted authorizing updateIdentifiers mutation', async () => {
      await withController(async ({ controller, options }) => {
        await controller.register(SECRET, IDENTIFIERS);
        const payload = { identifiers: IDENTIFIERS };
        const payloadHash = await hash(payload);
        const mutationFields = {
          id: '0xmutidentifiers',
          profileId: 'profile-1',
          operation: 'updateIdentifiers' as const,
          expectedVersion: 1,
          newVersion: 2,
          payloadHash,
          audiences: ['escrow-a', 'escrow-b'],
        };
        const mutation = {
          ...mutationFields,
          requestHash: await hash(mutationFields),
        };
        const authorizing = {
          phase: 'authorizing' as const,
          mutation,
          payload,
          identifier: PASSKEY,
        };
        const resumed = new MfaRecoveryController({
          ...options,
          messenger: getMessenger(getRootMessenger(options.authProvider)),
          state: {
            lockId: controller.state.lockId,
            pendingOperation: authorizing,
          },
        });

        await resumed.resume();

        expect(await resumed.getPhase()).toBe('idle');
        expect(
          bytesToHex((await recover(resumed, PASSKEY)).recoverySecret),
        ).toBe(bytesToHex(SECRET));
      });
    });

    it('is a no-op to resume or abort when idle', async () => {
      await withController(async ({ controller }) => {
        await controller.resume();
        await controller.abort();
        expect(await controller.getPhase()).toBe('idle');
      });
    });

    it('clears a writing mutation that already has every receipt', async () => {
      await withController(
        async ({ controller, options, escrowA, escrowB }) => {
          await controller.register(SECRET, IDENTIFIERS);
          const mutation = {
            id: '0xmut',
            profileId: 'profile-1',
            operation: 'updateRecoverySecret' as const,
            expectedVersion: 1,
            newVersion: 2,
            payloadHash: await hash({ recoverySecret: bytesToHex(SECRET_2) }),
            audiences: ['escrow-a', 'escrow-b'],
            requestHash: '0x',
          };
          mutation.requestHash = await hash({
            id: mutation.id,
            profileId: mutation.profileId,
            operation: mutation.operation,
            expectedVersion: mutation.expectedVersion,
            newVersion: mutation.newVersion,
            payloadHash: mutation.payloadHash,
            audiences: mutation.audiences,
          });
          const receipts = [
            await escrowA.createReceipt(mutation),
            await escrowB.createReceipt(mutation),
          ];
          const writing: PendingOperation = {
            phase: 'writing',
            mutation,
            authControllerToken: createAuthControllerToken({
              sub: 'profile-1',
              exp: unixNow() + 60,
              requestHash: mutation.requestHash,
              aal: 2,
            }),
            approvedIdentifiers: IDENTIFIERS,
            payload: {},
            identifier: PASSKEY,
            receipts,
          };
          const resumed = new MfaRecoveryController({
            ...options,
            messenger: getMessenger(getRootMessenger(options.authProvider)),
            state: { pendingOperation: writing },
          });
          await resumed.resume();
          expect(await resumed.getPhase()).toBe('idle');
        },
      );
    });

    it('rejects a persisted mutation with the wrong escrow audience', async () => {
      await withController(async ({ options }) => {
        const writing: PendingOperation = {
          phase: 'authorizing',
          mutation: {
            id: '0xmut',
            profileId: 'profile-1',
            operation: 'register',
            expectedVersion: 0,
            newVersion: 1,
            payloadHash: '0x',
            audiences: ['escrow-other'],
            requestHash: '0x',
          },
          payload: { identifiers: IDENTIFIERS },
          identifier: null,
        };
        const controller = new MfaRecoveryController({
          ...options,
          messenger: getMessenger(getRootMessenger(options.authProvider)),
          state: { pendingOperation: writing },
        });
        await expect(controller.resume()).rejects.toThrow(
          'Persisted mutation audiences do not match configured escrows',
        );
      });
    });

    it('rejects a pending payload that does not match the mutation hash', async () => {
      await withController(async ({ options }) => {
        const writing: PendingOperation = {
          phase: 'writing',
          mutation: {
            id: '0xmut',
            profileId: 'profile-1',
            operation: 'updateIdentifiers',
            expectedVersion: 1,
            newVersion: 2,
            payloadHash: '0xdead',
            audiences: ['escrow-a', 'escrow-b'],
            requestHash: '0x',
          },
          authControllerToken: createAuthControllerToken({
            sub: 'profile-1',
            exp: unixNow() + 60,
            requestHash: '0x',
          }),
          approvedIdentifiers: IDENTIFIERS,
          payload: { identifiers: IDENTIFIERS },
          identifier: PASSKEY,
          receipts: [],
        };
        const controller = new MfaRecoveryController({
          ...options,
          messenger: getMessenger(getRootMessenger(options.authProvider)),
          state: { pendingOperation: writing },
        });
        await expect(controller.resume()).rejects.toThrow(
          'Pending payload does not match mutation',
        );
      });
    });

    it('rejects a receipt from an unknown escrow', async () => {
      await withController(async ({ options }) => {
        const payload = { identifiers: IDENTIFIERS };
        const payloadHash = await hash({
          ...payload,
          recoverySecret: bytesToHex(SECRET),
        });
        const mutation = {
          id: '0xmut',
          profileId: 'profile-1',
          operation: 'register' as const,
          expectedVersion: 0,
          newVersion: 1,
          payloadHash,
          audiences: ['escrow-a', 'escrow-b'],
          requestHash: '',
        };
        mutation.requestHash = await hash({
          id: mutation.id,
          profileId: mutation.profileId,
          operation: mutation.operation,
          expectedVersion: mutation.expectedVersion,
          newVersion: mutation.newVersion,
          payloadHash: mutation.payloadHash,
          audiences: mutation.audiences,
        });
        const writing: PendingOperation = {
          phase: 'writing',
          mutation,
          authControllerToken: createAuthControllerToken({
            sub: 'profile-1',
            exp: unixNow() + 60,
            requestHash: mutation.requestHash,
            aal: 2,
            identifiersHash: await hash(payload.identifiers),
          }),
          approvedIdentifiers: IDENTIFIERS,
          payload,
          identifier: null,
          receipts: [
            {
              mutationId: '0xmut',
              requestHash: mutation.requestHash,
              escrowId: 'escrow-z',
              version: 1,
              receiptKeyId: '0xreceipt',
              signature: '0x',
            },
          ],
        };
        const controller = new MfaRecoveryController({
          ...options,
          messenger: getMessenger(getRootMessenger(options.authProvider)),
          state: { pendingOperation: writing },
        });
        await expect(controller.resume()).rejects.toThrow(
          'Receipt escrow is not configured',
        );
      });
    });

    it('rejects an invalid persisted receipt', async () => {
      await withController(async ({ options, escrowA }) => {
        escrowA.invalidReceipts = true;
        const payload = { identifiers: IDENTIFIERS };
        const payloadHash = await hash({
          ...payload,
          recoverySecret: bytesToHex(SECRET),
        });
        const mutation = {
          id: '0xmut',
          profileId: 'profile-1',
          operation: 'register' as const,
          expectedVersion: 0,
          newVersion: 1,
          payloadHash,
          audiences: ['escrow-a', 'escrow-b'],
          requestHash: '',
        };
        mutation.requestHash = await hash({
          id: mutation.id,
          profileId: mutation.profileId,
          operation: mutation.operation,
          expectedVersion: mutation.expectedVersion,
          newVersion: mutation.newVersion,
          payloadHash: mutation.payloadHash,
          audiences: mutation.audiences,
        });
        const writing: PendingOperation = {
          phase: 'writing',
          mutation,
          authControllerToken: createAuthControllerToken({
            sub: 'profile-1',
            exp: unixNow() + 60,
            requestHash: mutation.requestHash,
            aal: 2,
            identifiersHash: await hash(payload.identifiers),
          }),
          approvedIdentifiers: IDENTIFIERS,
          payload,
          identifier: null,
          receipts: [
            {
              mutationId: '0xmut',
              requestHash: mutation.requestHash,
              escrowId: 'escrow-a',
              version: 1,
              receiptKeyId: '0xreceipt',
              signature: '0x',
            },
          ],
        };
        const controller = new MfaRecoveryController({
          ...options,
          messenger: getMessenger(getRootMessenger(options.authProvider)),
          state: { pendingOperation: writing },
        });
        await expect(controller.resume()).rejects.toThrow(
          'Invalid mutation receipt',
        );
      });
    });

    it('rejects a newly issued invalid receipt', async () => {
      await withController(async ({ controller, escrowA }) => {
        escrowA.invalidReceipts = true;
        await expect(controller.register(SECRET, IDENTIFIERS)).rejects.toThrow(
          'Invalid mutation receipt',
        );
      });
    });

    it('persists valid receipts before reporting an invalid receipt', async () => {
      await withController(async ({ controller, escrowA, escrowB }) => {
        escrowA.invalidReceipts = true;

        await expect(controller.register(SECRET, IDENTIFIERS)).rejects.toThrow(
          'Invalid mutation receipt',
        );

        const pending = controller.state
          .pendingOperation as WritingPendingOperation;
        expect(pending.receipts).toStrictEqual([
          expect.objectContaining({ escrowId: 'escrow-b' }),
        ]);
        expect(await escrowB.getRecoveryMetadata('profile-1')).toStrictEqual({
          version: 1,
          lastMutationId: expect.any(String) as string,
        });
      });
    });

    it('rejects a receipt whose escrow id does not match its target', async () => {
      await withController(async ({ controller, escrowA }) => {
        vi.spyOn(escrowA, 'applyMutation').mockResolvedValue({
          mutationId: '0xmutation',
          requestHash: '0xrequest',
          escrowId: 'escrow-z',
          version: 1,
          receiptKeyId: '0xreceipt',
          signature: '0xsignature',
        });
        vi.spyOn(escrowA, 'verifyReceipt').mockResolvedValue(true);

        await expect(controller.register(SECRET, IDENTIFIERS)).rejects.toThrow(
          'Invalid mutation receipt',
        );
      });
    });

    it('treats receipt verification errors as invalid receipts', async () => {
      await withController(async ({ controller, escrowA }) => {
        vi.spyOn(escrowA, 'verifyReceipt').mockRejectedValue(
          new Error('verification failed'),
        );

        await expect(controller.register(SECRET, IDENTIFIERS)).rejects.toThrow(
          'Invalid mutation receipt',
        );
      });
    });

    it('refreshes an expired AuthController token while resuming', async () => {
      await withController(async ({ controller, escrowA, options }) => {
        await controller.register(SECRET, IDENTIFIERS);
        escrowA.failNextApplyCount = 1;
        await expect(
          controller.updateRecoverySecret(PASSKEY, SECRET_2, REGISTERED_EPOCH),
        ).rejects.toBeInstanceOf(IncompleteMutationError);
        const pending = controller.state
          .pendingOperation as WritingPendingOperation;
        const resumed = new MfaRecoveryController({
          ...options,
          messenger: getMessenger(getRootMessenger(options.authProvider)),
          state: {
            lockId: controller.state.lockId,
            pendingOperation: {
              ...pending,
              authControllerToken: createAuthControllerToken({
                sub: 'profile-1',
                exp: 0,
                requestHash: pending.mutation.requestHash,
                aal: 2,
              }),
            },
          },
        });
        options.authProvider.identifiers = [...IDENTIFIERS, OTHER_PASSKEY];
        const apply = vi.spyOn(escrowA, 'applyMutation');
        await resumed.resume();
        expect(apply.mock.calls[0][4]).toStrictEqual(
          options.authProvider.identifiers,
        );
        expect(await resumed.getPhase()).toBe('idle');
      });
    });

    it('rejects a pending operation that is not an object before external calls', async () => {
      await withController(async ({ escrowA, escrowB, options }) => {
        const auth = vi.spyOn(options.authProvider, 'requestMfaApproval');
        const availabilityA = vi.spyOn(escrowA, 'isAvailable');
        const availabilityB = vi.spyOn(escrowB, 'isAvailable');
        const controller = new MfaRecoveryController({
          ...options,
          messenger: getMessenger(getRootMessenger(options.authProvider)),
          state: {
            pendingOperation: 'ciphertext' as unknown as PendingOperation,
          },
        });

        await expect(controller.resume()).rejects.toThrow(
          'Invalid pending operation',
        );

        expect(auth).not.toHaveBeenCalled();
        expect(availabilityA).not.toHaveBeenCalled();
        expect(availabilityB).not.toHaveBeenCalled();
      });
    });

    it.each([
      {
        name: 'an invalid phase',
        mutate: async (pending: Record<string, unknown>): Promise<void> => {
          pending.phase = 'invalid';
        },
      },
      {
        name: 'a malformed mutation',
        mutate: async (pending: Record<string, unknown>): Promise<void> => {
          pending.mutation = null;
        },
      },
      {
        name: 'an operation and payload mismatch',
        mutate: async (pending: Record<string, unknown>): Promise<void> => {
          const mutation = pending.mutation as Record<string, unknown>;
          mutation.operation = 'updateIdentifiers';
          pending.payload = {};
        },
      },
      {
        name: 'a malformed payload',
        mutate: async (pending: Record<string, unknown>): Promise<void> => {
          pending.payload = null;
        },
      },
      {
        name: 'a persisted recovery secret',
        mutate: async (pending: Record<string, unknown>): Promise<void> => {
          pending.payload = { recoverySecret: bytesToHex(SECRET_2) };
        },
      },
      {
        name: 'a persisted register recovery secret',
        mutate: async (pending: Record<string, unknown>): Promise<void> => {
          const mutation = pending.mutation as Record<string, unknown>;
          mutation.operation = 'register';
          mutation.expectedVersion = 0;
          mutation.newVersion = 1;
          pending.identifier = null;
          pending.payload = {
            identifiers: IDENTIFIERS,
            recoverySecret: bytesToHex(SECRET_2),
          };
        },
      },
      {
        name: 'an identifier payload with invalid entries',
        mutate: async (pending: Record<string, unknown>): Promise<void> => {
          const mutation = pending.mutation as Record<string, unknown>;
          mutation.operation = 'updateIdentifiers';
          pending.payload = { identifiers: [{}] };
        },
      },
      {
        name: 'duplicate identifiers',
        mutate: async (pending: Record<string, unknown>): Promise<void> => {
          const mutation = pending.mutation as Record<string, unknown>;
          const payload = { identifiers: [PASSKEY, PASSKEY] };
          const payloadHash = await hash(payload);
          const fields = {
            id: mutation.id,
            profileId: mutation.profileId,
            operation: 'updateIdentifiers',
            expectedVersion: mutation.expectedVersion,
            newVersion: mutation.newVersion,
            payloadHash,
            audiences: mutation.audiences,
          };
          pending.mutation = {
            ...fields,
            requestHash: await hash(fields),
          };
          pending.payload = payload;
          pending.authControllerToken = createAuthControllerToken({
            sub: 'profile-1',
            exp: unixNow() + 60,
            requestHash: await hash(fields),
            identifiersHash: await hash(payload.identifiers),
          });
        },
      },
      {
        name: 'a non-null register identifier',
        mutate: async (pending: Record<string, unknown>): Promise<void> => {
          const mutation = pending.mutation as Record<string, unknown>;
          mutation.operation = 'register';
          pending.payload = { identifiers: IDENTIFIERS };
          pending.identifier = PASSKEY;
        },
      },
      {
        name: 'a non-zero register expectedVersion',
        mutate: async (pending: Record<string, unknown>): Promise<void> => {
          const mutation = pending.mutation as Record<string, unknown>;
          mutation.operation = 'register';
          mutation.expectedVersion = 1;
          mutation.newVersion = 2;
          pending.identifier = null;
          pending.payload = { identifiers: IDENTIFIERS };
        },
      },
      {
        name: 'a null update identifier',
        mutate: async (pending: Record<string, unknown>): Promise<void> => {
          pending.identifier = null;
        },
      },
      {
        name: 'an unknown identifier type',
        mutate: async (pending: Record<string, unknown>): Promise<void> => {
          pending.identifier = {
            type: 'unknown',
            namespace: 'example.com',
            value: 'unknown',
            verifier: null,
          };
        },
      },
      {
        name: 'a non-consecutive version',
        mutate: async (pending: Record<string, unknown>): Promise<void> => {
          const mutation = pending.mutation as Record<string, unknown>;
          mutation.expectedVersion = 4;
          mutation.newVersion = 6;
        },
      },
      {
        name: 'a mismatched payload hash',
        mutate: async (pending: Record<string, unknown>): Promise<void> => {
          const mutation = pending.mutation as Record<string, unknown>;
          mutation.payloadHash = '0xwrong-payload-hash';
        },
      },
      {
        name: 'a mismatched mutation request hash',
        mutate: async (pending: Record<string, unknown>): Promise<void> => {
          const mutation = pending.mutation as Record<string, unknown>;
          mutation.requestHash = '0xwrong-request-hash';
        },
      },
      {
        name: 'an out-of-order audience list',
        mutate: async (pending: Record<string, unknown>): Promise<void> => {
          const mutation = pending.mutation as Record<string, unknown>;
          mutation.audiences = ['escrow-b', 'escrow-a'];
        },
      },
      {
        name: 'an invalid AuthController token',
        mutate: async (pending: Record<string, unknown>): Promise<void> => {
          pending.authControllerToken = createAuthControllerToken({
            sub: 'profile-1',
            exp: unixNow() + 60,
            requestHash: '0xwrong-token-request-hash',
            aal: 2,
          });
        },
      },
      {
        name: 'a malformed AuthController token',
        mutate: async (pending: Record<string, unknown>): Promise<void> => {
          pending.authControllerToken = null;
        },
      },
      {
        name: 'an AuthController token with invalid fields',
        mutate: async (pending: Record<string, unknown>): Promise<void> => {
          pending.authControllerToken = {};
        },
      },
      {
        name: 'an AuthController token without step-up assurance',
        mutate: async (pending: Record<string, unknown>): Promise<void> => {
          const mutation = pending.mutation as Record<string, unknown>;
          pending.authControllerToken = createAuthControllerToken({
            sub: 'profile-1',
            exp: unixNow() + 60,
            requestHash: mutation.requestHash as string,
          });
        },
      },
      {
        name: 'malformed approved identifiers',
        mutate: async (pending: Record<string, unknown>): Promise<void> => {
          pending.approvedIdentifiers = [{}];
        },
      },
      {
        name: 'an invalid receipt array',
        mutate: async (pending: Record<string, unknown>): Promise<void> => {
          pending.receipts = null;
        },
      },
      {
        name: 'a receipt with invalid fields',
        mutate: async (pending: Record<string, unknown>): Promise<void> => {
          pending.receipts = [{}];
        },
      },
      {
        name: 'duplicate receipts',
        mutate: async (pending: Record<string, unknown>): Promise<void> => {
          const mutation = pending.mutation as Record<string, unknown>;
          const receipt = {
            mutationId: mutation.id,
            requestHash: mutation.requestHash,
            escrowId: 'escrow-a',
            version: mutation.newVersion,
            receiptKeyId: '0xreceipt',
            signature: '0xsignature',
          };
          pending.receipts = [receipt, receipt];
        },
      },
    ])(
      'rejects persisted state with $name before external calls',
      async ({ mutate }) => {
        await withController(async ({ escrowA, escrowB, options }) => {
          const pending = structuredClone(
            await getValidWritingPending(options.escrows),
          ) as unknown as Record<string, unknown>;
          await mutate(pending);
          const auth = vi.spyOn(options.authProvider, 'requestMfaApproval');
          const availabilityA = vi.spyOn(escrowA, 'isAvailable');
          const availabilityB = vi.spyOn(escrowB, 'isAvailable');
          const applyA = vi.spyOn(escrowA, 'applyMutation');
          const applyB = vi.spyOn(escrowB, 'applyMutation');
          const controller = new MfaRecoveryController({
            ...options,
            messenger: getMessenger(getRootMessenger(options.authProvider)),
            state: {
              pendingOperation: pending as unknown as PendingOperation,
            },
          });

          await expect(controller.resume()).rejects.toThrow(/./u);

          expect(auth).not.toHaveBeenCalled();
          expect(availabilityA).not.toHaveBeenCalled();
          expect(availabilityB).not.toHaveBeenCalled();
          expect(applyA).not.toHaveBeenCalled();
          expect(applyB).not.toHaveBeenCalled();
        });
      },
    );
  });

  describe('after a restart', () => {
    it('persists no recovery secret', async () => {
      await withController(async ({ controller, escrowA }) => {
        escrowA.failNextApplyCount = 1;
        await expect(
          controller.register(SECRET, IDENTIFIERS),
        ).rejects.toBeInstanceOf(IncompleteMutationError);
        expect(controller.state.pendingOperation?.payload).toStrictEqual({
          identifiers: IDENTIFIERS,
        });
        await controller.resume();
        escrowA.failNextApplyCount = 1;
        await expect(
          controller.updateRecoverySecret(PASSKEY, SECRET_2, REGISTERED_EPOCH),
        ).rejects.toBeInstanceOf(IncompleteMutationError);

        expect(controller.state.pendingOperation?.payload).toStrictEqual({});
        const persisted = JSON.stringify(controller.state);
        expect(persisted).not.toContain(bytesToHex(SECRET).slice(2));
        expect(persisted).not.toContain(bytesToHex(SECRET_2).slice(2));
      });
    });

    it('reads back the recovery secret from an escrow that applied the update', async () => {
      await withController(
        async ({ controller, escrowA, escrowB, options }) => {
          await controller.register(SECRET, IDENTIFIERS);
          escrowA.failNextApplyCount = 1;
          await expect(
            controller.updateRecoverySecret(
              PASSKEY,
              SECRET_2,
              REGISTERED_EPOCH,
            ),
          ).rejects.toBeInstanceOf(IncompleteMutationError);
          const restarted = restart(controller, options);
          const readA = vi.spyOn(escrowA, 'getSecret');
          const readB = vi.spyOn(escrowB, 'getSecret');
          escrowA.failNextApplyCount = 1;

          await expect(restarted.resume()).rejects.toBeInstanceOf(
            IncompleteMutationError,
          );
          await restarted.resume();

          expect(readA).not.toHaveBeenCalled();
          expect(readB).toHaveBeenCalledTimes(1);
          expect(await restarted.getPhase()).toBe('idle');
          escrowB.available = false;
          expect(
            bytesToHex((await recover(restarted, PASSKEY)).recoverySecret),
          ).toBe(bytesToHex(SECRET_2));
        },
      );
    });

    it('renews a write approval that expires while reading back the recovery secret', async () => {
      let now = unixNow();
      await withController(
        { now: (): number => now },
        async ({ controller, authProvider, escrowA, escrowB, options }) => {
          await controller.register(SECRET, IDENTIFIERS);
          escrowA.failNextApplyCount = 1;
          await expect(
            controller.updateRecoverySecret(
              PASSKEY,
              SECRET_2,
              REGISTERED_EPOCH,
            ),
          ).rejects.toBeInstanceOf(IncompleteMutationError);
          const { requestHash } = (
            controller.state.pendingOperation as PendingOperation
          ).mutation;
          const restarted = restart(controller, options);
          const getSecret = escrowB.getSecret.bind(escrowB);
          vi.spyOn(escrowB, 'getSecret').mockImplementation(async (...args) => {
            const secret = await getSecret(...args);
            now += 6 * 60;
            return secret;
          });
          const auth = vi.spyOn(authProvider, 'requestMfaApproval');

          await restarted.resume();

          expect(auth).toHaveBeenCalledWith(
            expect.objectContaining({ requestHash, requireVerification: true }),
          );
          expect(await restarted.getPhase()).toBe('idle');
          escrowB.available = false;
          expect(
            bytesToHex((await recover(restarted, PASSKEY)).recoverySecret),
          ).toBe(bytesToHex(SECRET_2));
        },
      );
    });

    it('reads back the recovery secret of a register with the given identifier', async () => {
      await withController(
        async ({ controller, escrowA, escrowB, options }) => {
          escrowA.failNextApplyCount = 1;
          await expect(
            controller.register(SECRET, IDENTIFIERS),
          ).rejects.toBeInstanceOf(IncompleteMutationError);
          const restarted = restart(controller, options);

          await expect(restarted.resume()).rejects.toMatchObject({
            code: 'identifier_required',
          });
          expect(await restarted.getPhase()).toBe('writing');
          await restarted.resume(PASSKEY);

          expect(await restarted.getPhase()).toBe('idle');
          escrowB.available = false;
          expect(
            bytesToHex((await recover(restarted, PASSKEY)).recoverySecret),
          ).toBe(bytesToHex(SECRET));
        },
      );
    });

    it('keeps a mutation no escrow applied until its approval expires', async () => {
      let now = unixNow();
      await withController(
        { now: (): number => now },
        async ({ controller, authProvider, escrowA, escrowB, options }) => {
          await controller.register(SECRET, IDENTIFIERS);
          escrowA.failNextApplyCount = 1;
          escrowB.failNextApplyCount = 1;
          await expect(
            controller.updateRecoverySecret(
              PASSKEY,
              SECRET_2,
              REGISTERED_EPOCH,
            ),
          ).rejects.toBeInstanceOf(IncompleteMutationError);
          const restarted = restart(controller, options);
          const auth = vi.spyOn(authProvider, 'requestMfaApproval');
          const applyA = vi.spyOn(escrowA, 'applyMutation');
          const applyB = vi.spyOn(escrowB, 'applyMutation');

          await expect(restarted.resume()).rejects.toMatchObject({
            code: 'recovery_secret_unavailable',
          });
          expect(auth).not.toHaveBeenCalled();
          expect(await restarted.getPhase()).toBe('writing');

          now += 10 * 60;
          await expect(restarted.resume()).rejects.toBeInstanceOf(
            MutationRejectedError,
          );
          expect(applyA).not.toHaveBeenCalled();
          expect(applyB).not.toHaveBeenCalled();
          expect(await restarted.getPhase()).toBe('idle');
        },
      );
    });

    it('refuses a read-back recovery secret that does not match the mutation', async () => {
      await withController(
        async ({ controller, escrowA, escrowB, options }) => {
          await controller.register(SECRET, IDENTIFIERS);
          escrowA.failNextApplyCount = 1;
          await expect(
            controller.updateRecoverySecret(
              PASSKEY,
              SECRET_2,
              REGISTERED_EPOCH,
            ),
          ).rejects.toBeInstanceOf(IncompleteMutationError);
          escrowB.patchRecord('profile-1', {
            recoverySecret: bytesToHex(SECRET),
          });
          const restarted = restart(controller, options);
          const applyA = vi.spyOn(escrowA, 'applyMutation');

          await expect(restarted.resume()).rejects.toMatchObject({
            code: 'payload_mismatch',
          });

          expect(applyA).not.toHaveBeenCalled();
          expect(await restarted.getPhase()).toBe('writing');
        },
      );
    });

    it('refuses a read-back recovery secret from another version', async () => {
      await withController(
        async ({ controller, escrowA, escrowB, options }) => {
          await controller.register(SECRET, IDENTIFIERS);
          escrowA.failNextApplyCount = 1;
          await expect(
            controller.updateRecoverySecret(
              PASSKEY,
              SECRET_2,
              REGISTERED_EPOCH,
            ),
          ).rejects.toBeInstanceOf(IncompleteMutationError);
          escrowB.patchRecord('profile-1', { version: REGISTERED_EPOCH + 2 });
          const restarted = restart(controller, options);
          const applyA = vi.spyOn(escrowA, 'applyMutation');

          await expect(restarted.resume()).rejects.toMatchObject({
            code: 'read_failed',
          });

          expect(applyA).not.toHaveBeenCalled();
          expect(await restarted.getPhase()).toBe('writing');
        },
      );
    });

    it('refuses to read back the recovery secret for another profile', async () => {
      await withController(
        async ({ controller, authProvider, escrowA, escrowB, options }) => {
          await controller.register(SECRET, IDENTIFIERS);
          escrowA.failNextApplyCount = 1;
          await expect(
            controller.updateRecoverySecret(
              PASSKEY,
              SECRET_2,
              REGISTERED_EPOCH,
            ),
          ).rejects.toBeInstanceOf(IncompleteMutationError);
          const restarted = restart(controller, options);
          authProvider.profileId = 'profile-2';
          const readB = vi.spyOn(escrowB, 'getSecret');

          await expect(restarted.resume()).rejects.toMatchObject({
            code: 'invalid_pending_operation',
          });

          expect(readB).not.toHaveBeenCalled();
          expect(await restarted.getPhase()).toBe('writing');
        },
      );
    });

    it('checks an escrow that applied the mutation is available before logging in', async () => {
      await withController(
        async ({ controller, escrowA, escrowB, options }) => {
          await controller.register(SECRET, IDENTIFIERS);
          escrowA.failNextApplyCount = 1;
          await expect(
            controller.updateRecoverySecret(
              PASSKEY,
              SECRET_2,
              REGISTERED_EPOCH,
            ),
          ).rejects.toBeInstanceOf(IncompleteMutationError);
          const restarted = restart(controller, options);
          escrowB.available = false;
          const login = vi.spyOn(
            options.identifierAuthProvider,
            'getKeyBoundIdentifierLogin',
          );

          await expect(restarted.resume()).rejects.toMatchObject({
            code: 'no_available_escrow',
          });

          expect(login).not.toHaveBeenCalled();
          expect(await restarted.getPhase()).toBe('writing');
        },
      );
    });
  });

  describe('identifier registry', () => {
    it('rejects unknown identifier types', async () => {
      await withController(async ({ controller }) => {
        await expect(
          controller.register(SECRET, [
            { type: 'unknown', namespace: 'x', value: 'y', verifier: null },
            PASSKEY,
          ]),
        ).rejects.toThrow('Unknown identifier type');
      });
    });

    it.each(['emailOtp', 'smsOtp'])(
      'rejects %s until escrow-challenge OTP is implemented',
      async (type) => {
        await withController(async ({ controller }) => {
          await expect(
            controller.register(SECRET, [
              { type, namespace: 'x', value: 'y', verifier: null },
              PASSKEY,
            ]),
          ).rejects.toThrow('Unknown identifier type');
        });
      },
    );

    it.each([
      { ...WALLET, namespace: 'example.com:2' },
      { ...WALLET, verifier: undefined },
      ...[
        {},
        { domain: 1, chainId: 1 },
        { domain: '', chainId: 1 },
        { domain: 'example.com' },
        { domain: 'example.com', chainId: '1' },
        { domain: 'example.com', chainId: -1 },
        { domain: 'example.com', chainId: 1.5 },
        { domain: 'example.com', chainId: NaN },
        { domain: 'example.com', chainId: Infinity },
        { domain: 'example.com', chainId: Number.MAX_SAFE_INTEGER + 1 },
      ].map((verifier) => ({
        ...WALLET,
        verifier: verifier as Json,
        namespace: `${String(verifier.domain)}:${String(verifier.chainId)}`,
      })),
    ])(
      'rejects a SIWE identifier with an invalid verifier or namespace',
      async (wallet) => {
        await withController(async ({ controller, authProvider }) => {
          const authorize = vi.spyOn(authProvider, 'requestMfaApproval');
          await expect(
            controller.register(SECRET, [PASSKEY, wallet]),
          ).rejects.toMatchObject({ code: 'invalid_identifier' });
          await expect(
            controller.updateIdentifiers(PASSKEY, [PASSKEY, wallet], 0),
          ).rejects.toMatchObject({ code: 'invalid_identifier' });
          expect(authorize).not.toHaveBeenCalled();
          expect(controller.state.pendingOperation).toBeNull();
        });
      },
    );

    it.each([
      { domain: 'localhost:3010', chainId: 1 },
      { domain: 'example.com', chainId: 0 },
      { domain: 'example.com', chainId: Number.MAX_SAFE_INTEGER },
    ])('accepts valid SIWE verifier %j', async (verifier) => {
      await withController(async ({ controller }) => {
        const wallet = {
          ...WALLET,
          verifier,
          namespace: `${verifier.domain}:${verifier.chainId}`,
        };
        expect(
          await controller.register(SECRET, [PASSKEY, wallet]),
        ).toBeUndefined();
      });
    });
  });
});

type RootMessenger = Messenger<
  MockAnyNamespace,
  MessengerActions<MfaRecoveryControllerMessenger>,
  MessengerEvents<MfaRecoveryControllerMessenger>
>;

type WithControllerCallback<ReturnValue> = (payload: {
  controller: MfaRecoveryController;
  authProvider: StubAuthProvider;
  lockProvider: StubRecoveryLockProvider;
  rootMessenger: RootMessenger;
  controllerMessenger: MfaRecoveryControllerMessenger;
  escrowA: StubEscrowProvider;
  escrowB: StubEscrowProvider;
  options: ReturnType<typeof getOptions>;
}) => Promise<ReturnValue> | ReturnValue;

function getRootMessenger(
  authProvider = new StubAuthProvider(IDENTIFIERS),
): RootMessenger {
  const rootMessenger: RootMessenger = new Messenger({
    namespace: MOCK_ANY_NAMESPACE,
  });
  rootMessenger.registerActionHandler(
    'AuthenticationController:refreshCanonicalProfileId',
    async () => await authProvider.refreshCanonicalProfileId(),
  );
  rootMessenger.registerActionHandler(
    'AuthenticationController:requestMfaApproval',
    async (request) => await authProvider.requestMfaApproval(request),
  );
  rootMessenger.registerActionHandler(
    'SeedlessOnboardingController:getState',
    () => SEEDLESS_STATE,
  );
  return rootMessenger;
}

function getMessenger(
  rootMessenger: RootMessenger,
): MfaRecoveryControllerMessenger {
  const messenger: MfaRecoveryControllerMessenger = new Messenger({
    namespace: 'MfaRecoveryController',
    parent: rootMessenger,
  });
  rootMessenger.delegate({
    messenger,
    actions: [
      'AuthenticationController:refreshCanonicalProfileId',
      'AuthenticationController:requestMfaApproval',
      'SeedlessOnboardingController:getState',
    ],
  });
  return messenger;
}

function getOptions(
  escrowA: StubEscrowProvider,
  escrowB: StubEscrowProvider,
): MfaRecoveryControllerOptions & {
  authProvider: StubAuthProvider;
  lockProvider: StubRecoveryLockProvider;
  trustedIdentifierStore: StubTrustedIdentifierStore;
} {
  const authProvider = new StubAuthProvider(IDENTIFIERS);
  return {
    messenger: getMessenger(getRootMessenger(authProvider)),
    authProvider,
    lockProvider: new StubRecoveryLockProvider(authProvider),
    identifierAuthProvider: new StubIdentifierAuthProvider(),
    trustedIdentifierStore: new StubTrustedIdentifierStore([...TRUSTED]),
    escrows: [escrowA, escrowB],
  };
}

// Same persisted state, but the in-memory recovery secret is gone.
function restart(
  controller: MfaRecoveryController,
  options: ReturnType<typeof getOptions>,
): MfaRecoveryController {
  return new MfaRecoveryController({
    ...options,
    messenger: getMessenger(getRootMessenger(options.authProvider)),
    state: { ...controller.state },
  });
}

// Same lease, but the pending mutation was lost, e.g. after a reinstall.
function restartWithoutPending(
  controller: MfaRecoveryController,
  options: ReturnType<typeof getOptions>,
): MfaRecoveryController {
  return new MfaRecoveryController({
    ...options,
    messenger: getMessenger(getRootMessenger(options.authProvider)),
    state: { lockId: controller.state.lockId },
  });
}
async function recover(
  controller: MfaRecoveryController,
  identifier: Identifier,
): Promise<RecoveredSecret> {
  const session = await controller.authenticateIdentifier(identifier);
  return await controller.getRecoverySecret(session);
}

async function getValidWritingPending(
  escrows: RecoveryEscrowProvider[],
): Promise<WritingPendingOperation> {
  const payload = {};
  const payloadHash = await hash({ recoverySecret: bytesToHex(SECRET_2) });
  const fields = {
    id: '0xvalid-pending',
    profileId: 'profile-1',
    operation: 'updateRecoverySecret' as const,
    expectedVersion: 1,
    newVersion: 2,
    payloadHash,
    audiences: escrows.map((escrow) => escrow.id),
  };
  return {
    phase: 'writing',
    mutation: {
      ...fields,
      requestHash: await hash(fields),
    },
    authControllerToken: createAuthControllerToken({
      sub: 'profile-1',
      exp: unixNow() + 60,
      requestHash: await hash(fields),
      aal: 2,
    }),
    approvedIdentifiers: IDENTIFIERS,
    payload,
    identifier: PASSKEY,
    receipts: [],
  };
}

type WithControllerOptions = {
  identifierAuthProvider?: RecoveryIdentifierAuthProvider;
  now?: () => number;
};

async function withController<ReturnValue>(
  ...args:
    | [WithControllerCallback<ReturnValue>]
    | [WithControllerOptions, WithControllerCallback<ReturnValue>]
): Promise<ReturnValue> {
  const [{ identifierAuthProvider, now }, testFunction] =
    args.length === 2 ? args : [{}, args[0]];
  const escrowA = new StubEscrowProvider(
    'escrow-a',
    await generateWrapKey(),
    await generateSigningKey(),
  );
  const escrowB = new StubEscrowProvider(
    'escrow-b',
    await generateWrapKey(),
    await generateSigningKey(),
  );
  const defaultOptions = getOptions(escrowA, escrowB);
  if (now !== undefined) {
    defaultOptions.authProvider.now = now;
    escrowA.now = now;
    escrowB.now = now;
  }
  const rootMessenger = getRootMessenger(defaultOptions.authProvider);
  const controllerMessenger = getMessenger(rootMessenger);
  const options = {
    ...defaultOptions,
    identifierAuthProvider:
      identifierAuthProvider ?? defaultOptions.identifierAuthProvider,
    messenger: controllerMessenger,
    ...(now === undefined ? {} : { now }),
  };
  const controller = new MfaRecoveryController(options);
  return await testFunction({
    controller,
    authProvider: options.authProvider,
    lockProvider: options.lockProvider,
    rootMessenger,
    controllerMessenger,
    escrowA,
    escrowB,
    options,
  });
}
