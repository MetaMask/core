import { deriveStateFromMetadata } from '@metamask/base-controller';
import { BrokenCircuitError, HttpError } from '@metamask/controller-utils';
import { KeyringTypes } from '@metamask/keyring-controller';
import type { InternalAccount } from '@metamask/keyring-internal-api';
import { Messenger, MOCK_ANY_NAMESPACE } from '@metamask/messenger';
import type {
  MockAnyNamespace,
  MessengerActions,
  MessengerEvents,
} from '@metamask/messenger';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

import {
  DEFAULT_INITIAL_DELAY_DURATION,
  getDefaultProfileMetricsControllerState,
  ProfileMetricsController,
} from './ProfileMetricsController.js';
import type {
  ProfileMetricsControllerMessenger,
  ProfileMetricsControllerState,
  ProofReconciliationResult,
} from './ProfileMetricsController.js';
import type {
  AccountOwnershipProof,
  AccountWithScopes,
  ProfileMetricsFetchNoncesRequest,
  ProfileMetricsSubmitMetricsRequest,
} from './ProfileMetricsService.js';
import { ProfileMetricsFetchError } from './ProfileMetricsService.js';
import type { ProofOfOwnershipSignRequest } from './ProofOfOwnershipService.js';
import { ProofUnsupportedNamespaceError } from './utils/canonicalize.js';
import * as canonicalizeUtils from './utils/canonicalize.js';

/**
 * Creates a mock InternalAccount object for testing purposes.
 *
 * @param address - The address of the mock account.
 * @param withEntropy - Whether to include entropy information in the account options. Defaults to true.
 * @param keyringType - The keyring type for the account.
 * @param entropyId - The entropy source ID of the account. Defaults to one derived from the address.
 * @returns A mock InternalAccount object.
 */
function createMockAccount(
  address: string,
  withEntropy = true,
  keyringType: string = 'Test Keyring',
  entropyId = `entropy-${address}`,
): InternalAccount {
  return {
    id: `id-${address}`,
    address,
    options: withEntropy
      ? {
          entropy: {
            id: entropyId,
            type: 'mnemonic',
            derivationPath: '',
            groupIndex: 0,
          },
        }
      : {},
    methods: [],
    scopes: ['eip155:1'],
    type: 'any:account',
    metadata: {
      keyring: {
        type: keyringType,
      },
      name: `Account ${address}`,
      importTime: 1713153716,
    },
  };
}

describe('ProfileMetricsController', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  describe('syncNow', () => {
    const address = '0x71C7656EC7ab88b098defB751B7401B5f6d8976F';
    const preparedState = {
      initialEnqueueCompleted: true,
      proofBackfillEnqueued: true,
      accountSourceBackfillEnqueued: true,
      reportedAccounts: [address],
    };

    it('is exposed through the messenger and skips the initial delay', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const startPolling = vi.spyOn(controller, 'startPolling');

        const result = await rootMessenger.call(
          'ProfileMetricsController:syncNow',
        );

        expect(result).toStrictEqual({
          status: 'completed',
          queue: null,
          reconciliation: [],
        });
        expect(controller.state.initialDelayEndTimestamp).toBe(Date.now());
        expect(controller.state.profileMetricsSyncStatus).toBe('idle');
        expect(startPolling).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
      });
    });

    it('prepares outstanding accounts after consent was unavailable on unlock', async () => {
      await withController(
        async ({
          controller,
          rootMessenger,
          registerAccounts,
          assertUserOptedIn,
          mockSubmitMetrics,
        }) => {
          registerAccounts([createMockAccount(address, false)]);
          assertUserOptedIn.mockReturnValue(false);
          rootMessenger.publish('KeyringController:unlock');
          await vi.advanceTimersByTimeAsync(0);
          expect(controller.state.initialEnqueueCompleted).toBe(false);
          assertUserOptedIn.mockReturnValue(true);

          const result = await controller.syncNow();

          expect(result).toMatchObject({
            status: 'completed',
            queue: { submittedAccountCount: 1, remainingAccountCount: 0 },
          });
          expect(mockSubmitMetrics).toHaveBeenCalledOnce();
          expect(controller.state.initialEnqueueCompleted).toBe(true);
          expect(controller.state.accountSourceBackfillEnqueued).toBe(true);
          controller.stopAllPolling();
        },
      );
    });

    it('defers enqueue completion on syncNow until accounts load', async () => {
      await withController(
        async ({ controller, registerAccounts, mockSubmitMetrics }) => {
          await controller.syncNow();

          expect(controller.state).toMatchObject({
            initialEnqueueCompleted: false,
            proofBackfillEnqueued: false,
            accountSourceBackfillEnqueued: false,
            syncQueue: {},
          });
          expect(mockSubmitMetrics).not.toHaveBeenCalled();

          registerAccounts([createMockAccount(address, false)]);
          await controller.syncNow();

          expect(controller.state).toMatchObject({
            initialEnqueueCompleted: true,
            proofBackfillEnqueued: true,
            accountSourceBackfillEnqueued: true,
            reportedAccounts: [address],
            syncQueue: {},
          });
          expect(mockSubmitMetrics).toHaveBeenCalledExactlyOnceWith({
            metametricsId: 'test-metrics-id',
            entropySourceId: null,
            accounts: [expect.objectContaining({ address })],
          });
          controller.stopAllPolling();
        },
      );
    });

    it('defers enqueue completion on unlock until accounts load', async () => {
      await withController(
        async ({
          controller,
          rootMessenger,
          registerAccounts,
          mockSubmitMetrics,
        }) => {
          vi.spyOn(controller, 'startPolling').mockReturnValue('polling-token');
          rootMessenger.publish('KeyringController:unlock');
          await vi.advanceTimersByTimeAsync(0);

          expect(controller.state).toMatchObject({
            initialEnqueueCompleted: false,
            proofBackfillEnqueued: false,
            accountSourceBackfillEnqueued: false,
            syncQueue: {},
          });

          registerAccounts([createMockAccount(address, false)]);
          rootMessenger.publish('KeyringController:unlock');
          await vi.advanceTimersByTimeAsync(0);
          await controller._executePoll();

          expect(controller.state).toMatchObject({
            initialEnqueueCompleted: true,
            proofBackfillEnqueued: true,
            accountSourceBackfillEnqueued: true,
            reportedAccounts: [address],
            syncQueue: {},
          });
          expect(mockSubmitMetrics).toHaveBeenCalledOnce();
        },
      );
    });

    it('preserves a persisted queue on unlock before accounts load', async () => {
      const syncQueue = {
        null: [{ address, scopes: ['eip155:1'] }],
      } satisfies ProfileMetricsControllerState['syncQueue'];
      await withController(
        { options: { state: { syncQueue } } },
        async ({ controller, rootMessenger }) => {
          vi.spyOn(controller, 'startPolling').mockReturnValue('polling-token');
          rootMessenger.publish('KeyringController:unlock');
          await vi.advanceTimersByTimeAsync(0);

          expect(controller.state).toMatchObject({
            initialEnqueueCompleted: false,
            proofBackfillEnqueued: false,
            accountSourceBackfillEnqueued: false,
            syncQueue,
          });
          controller.stopAllPolling();
        },
      );
    });

    it('retries reported accounts after a failed repair without requeueing them', async () => {
      await withController(
        {
          options: { state: { ...preparedState, initialDelayEndTimestamp: 0 } },
        },
        async ({
          controller,
          registerAccounts,
          mockFetchVerifiedAccounts,
          mockFetchNonces,
          mockSignProof,
          mockSubmitMetrics,
        }) => {
          registerAccounts([createMockAccount(address)]);
          mockFetchVerifiedAccounts.mockRejectedValueOnce(
            new HttpError(503, 'private'),
          );
          vi.spyOn(console, 'error').mockImplementation(() => undefined);
          await controller._executePoll();
          await controller._executePoll();
          expect(mockFetchVerifiedAccounts).toHaveBeenCalledOnce();
          mockFetchVerifiedAccounts.mockResolvedValue([]);
          mockFetchNonces.mockResolvedValue({ [address]: 'fresh-nonce' });
          mockSignProof.mockResolvedValue({
            nonce: 'fresh-nonce',
            signature: 'signature',
          });

          const result = await controller.syncNow();

          expect(result).toMatchObject({
            status: 'completed',
            queue: null,
            reconciliation: [{ outcome: 'success', proofSubmittedCount: 1 }],
          });
          expect(mockSubmitMetrics).toHaveBeenCalledOnce();
          expect(controller.state.syncQueue).toStrictEqual({});
          await controller._executePoll();
          expect(mockFetchVerifiedAccounts).toHaveBeenCalledTimes(2);
        },
      );
    });

    it('returns sanitized failures instead of treating caught repair failures as success', async () => {
      await withController(
        { options: { state: preparedState } },
        async ({ controller, registerAccounts, mockFetchVerifiedAccounts }) => {
          registerAccounts([createMockAccount(address)]);
          mockFetchVerifiedAccounts.mockRejectedValue(
            new HttpError(503, 'private-token'),
          );
          vi.spyOn(console, 'error').mockImplementation(() => undefined);

          const result = await controller.syncNow();

          expect(result).toMatchObject({
            status: 'completed',
            reconciliation: [
              {
                outcome: 'failed',
                failures: [{ stage: 'fetch_verified', httpStatus: 503 }],
              },
            ],
          });
          expect(JSON.stringify(result)).not.toContain('private-token');
          expect(JSON.stringify(result)).not.toContain(address);
          expect(controller.state.profileMetricsSyncStatus).toBe('idle');
        },
      );
    });

    it('skips signing and submission for accounts already verified by the backend', async () => {
      await withController(
        { options: { state: preparedState } },
        async ({
          controller,
          registerAccounts,
          mockFetchNonces,
          mockSignProof,
          mockSubmitMetrics,
        }) => {
          registerAccounts([createMockAccount(address)]);

          expect(await controller.syncNow()).toMatchObject({
            status: 'completed',
            reconciliation: [{ outcome: 'no_work' }],
          });
          expect(mockFetchNonces).not.toHaveBeenCalled();
          expect(mockSignProof).not.toHaveBeenCalled();
          expect(mockSubmitMetrics).not.toHaveBeenCalled();
        },
      );
    });

    it.each(['not_opted_in', 'locked'] as const)(
      'does not bypass %s',
      async (reason) => {
        await withController(
          async ({
            controller,
            assertUserOptedIn,
            mockIsUnlocked,
            mockSubmitMetrics,
            mockFetchVerifiedAccounts,
          }) => {
            mockIsUnlocked.mockReturnValue(reason !== 'locked');
            assertUserOptedIn.mockReturnValue(reason !== 'not_opted_in');

            expect(await controller.syncNow()).toStrictEqual({
              status: 'skipped',
              reason,
            });
            expect(controller.state.initialDelayEndTimestamp).toBeUndefined();
            expect(controller.state.initialEnqueueCompleted).toBe(false);
            expect(controller.state.profileMetricsSyncStatus).toBe('idle');
            expect(mockSubmitMetrics).not.toHaveBeenCalled();
            expect(mockFetchVerifiedAccounts).not.toHaveBeenCalled();
          },
        );
      },
    );

    it('exposes syncing status during scheduled and explicit runs', async () => {
      await withController(
        {
          options: { state: { ...preparedState, initialDelayEndTimestamp: 0 } },
        },
        async ({ controller, registerAccounts, mockFetchVerifiedAccounts }) => {
          registerAccounts([createMockAccount(address)]);
          mockFetchVerifiedAccounts.mockImplementation(async () => {
            expect(controller.state.profileMetricsSyncStatus).toBe('syncing');
            return [{ account: address, scopes: ['eip155:1'] }];
          });

          await controller._executePoll();
          expect(controller.state.profileMetricsSyncStatus).toBe('idle');
          await controller.syncNow();
          expect(controller.state.profileMetricsSyncStatus).toBe('idle');
          expect(mockFetchVerifiedAccounts).toHaveBeenCalledTimes(2);
        },
      );
    });

    it('does not emit state changes for an empty scheduled tick after reconciliation', async () => {
      await withController(
        {
          options: { state: { ...preparedState, initialDelayEndTimestamp: 0 } },
        },
        async ({
          controller,
          rootMessenger,
          registerAccounts,
          mockFetchVerifiedAccounts,
          mockSubmitMetrics,
        }) => {
          registerAccounts([createMockAccount(address)]);
          await controller._executePoll();
          expect(mockFetchVerifiedAccounts).toHaveBeenCalledTimes(1);
          expect(controller.state.syncQueue).toStrictEqual({});
          const onStateChange = vi.fn();
          rootMessenger.subscribe(
            'ProfileMetricsController:stateChange',
            onStateChange,
          );

          await controller._executePoll();

          expect(onStateChange).not.toHaveBeenCalled();
          expect(controller.state.profileMetricsSyncStatus).toBe('idle');
          expect(mockFetchVerifiedAccounts).toHaveBeenCalledTimes(1);
          expect(mockSubmitMetrics).not.toHaveBeenCalled();
        },
      );
    });

    it('keeps empty scheduled ticks quiet without consuming reconciliation before accounts load', async () => {
      await withController(
        {
          options: { state: { ...preparedState, initialDelayEndTimestamp: 0 } },
        },
        async ({
          controller,
          rootMessenger,
          registerAccounts,
          mockFetchVerifiedAccounts,
          mockSubmitMetrics,
        }) => {
          const onStateChange = vi.fn();
          rootMessenger.subscribe(
            'ProfileMetricsController:stateChange',
            onStateChange,
          );

          await controller._executePoll();
          await controller._executePoll();

          expect(onStateChange).not.toHaveBeenCalled();
          expect(controller.state.profileMetricsSyncStatus).toBe('idle');
          expect(mockFetchVerifiedAccounts).not.toHaveBeenCalled();
          expect(mockSubmitMetrics).not.toHaveBeenCalled();

          registerAccounts([createMockAccount(address)]);
          await controller._executePoll();

          expect(mockFetchVerifiedAccounts).toHaveBeenCalledTimes(1);
          expect(controller.state.profileMetricsSyncStatus).toBe('idle');
        },
      );
    });

    it('restores idle status and rejects unexpected preparation errors', async () => {
      await withController(async ({ controller, rootMessenger }) => {
        const error = new Error('Accounts unavailable');
        rootMessenger.unregisterActionHandler('AccountsController:getState');
        rootMessenger.registerActionHandler(
          'AccountsController:getState',
          () => {
            throw error;
          },
        );

        await expect(controller.syncNow()).rejects.toThrow(error);

        expect(controller.state.profileMetricsSyncStatus).toBe('idle');
      });
    });

    it('returns circuit-breaker failures and retains queued accounts for retry', async () => {
      await withController(
        {
          options: {
            state: {
              ...preparedState,
              syncQueue: { null: [{ address, scopes: ['eip155:1'] }] },
            },
          },
        },
        async ({ controller, mockSubmitMetrics }) => {
          mockSubmitMetrics.mockRejectedValue(new BrokenCircuitError());
          vi.spyOn(console, 'error').mockImplementation(() => undefined);

          const result = await controller.syncNow();

          expect(result).toMatchObject({
            status: 'completed',
            queue: {
              submittedAccountCount: 0,
              remainingAccountCount: 1,
              failures: [{ stage: 'submit', breakerStatus: 'open' }],
            },
          });
          expect(controller.state.syncQueue.null).toHaveLength(1);
          expect(controller.state.profileMetricsSyncStatus).toBe('idle');
        },
      );
    });

    it('serializes explicit runs with a scheduled tick and rechecks lock before queued work', async () => {
      await withController(
        {
          options: { state: { ...preparedState, initialDelayEndTimestamp: 0 } },
        },
        async ({
          controller,
          registerAccounts,
          mockFetchVerifiedAccounts,
          mockIsUnlocked,
        }) => {
          registerAccounts([createMockAccount(address)]);
          let release = (): void => undefined;
          const pending = new Promise<{ account: string; scopes: string[] }[]>(
            (resolve) => {
              release = (): void => resolve([]);
            },
          );
          mockFetchVerifiedAccounts.mockReturnValue(pending);
          const poll = controller._executePoll();
          await vi.waitFor(() =>
            expect(mockFetchVerifiedAccounts).toHaveBeenCalledOnce(),
          );
          const immediate = controller.syncNow();
          mockIsUnlocked.mockReturnValue(false);
          release();
          await poll;

          expect(await immediate).toStrictEqual({
            status: 'skipped',
            reason: 'locked',
          });
          expect(mockFetchVerifiedAccounts).toHaveBeenCalledOnce();
          expect(controller.state.profileMetricsSyncStatus).toBe('idle');
        },
      );
    });
  });

  describe('proof reconciliation', () => {
    const address = '0x71C7656EC7ab88b098defB751B7401B5f6d8976F';
    const otherAddress = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
    const proof = { nonce: 'nonce', signature: '0xsignature' };

    it('reports HTTP status without inferring circuit state', async () => {
      const error = new HttpError(503, 'private');
      await withController(
        {
          options: {
            state: {
              initialDelayEndTimestamp: 0,
              syncQueue: { null: [{ address, scopes: ['eip155:1'] }] },
            },
          },
        },
        async ({ controller, rootMessenger, mockSubmitMetrics }) => {
          const completed = vi.fn();
          rootMessenger.subscribe(
            'ProfileMetricsController:syncQueueProcessed',
            completed,
          );
          mockSubmitMetrics.mockRejectedValue(error);
          vi.spyOn(console, 'error').mockImplementation(() => undefined);

          await controller._executePoll();

          expect(completed).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
              failures: [
                {
                  stage: 'submit',
                  errorCategory: 'http',
                  httpStatus: 503,
                  namespace: 'eip155',
                  accountCount: 1,
                },
              ],
            }),
          );
          expect(JSON.stringify(completed.mock.calls)).not.toContain('private');
        },
      );
    });

    it('preserves signing and submission failures in the same recovery result', async () => {
      await withController(
        { options: { state: { initialDelayEndTimestamp: 0 } } },
        async ({
          controller,
          rootMessenger,
          registerAccounts,
          mockFetchVerifiedAccounts,
          mockFetchNonces,
          mockSignProof,
          mockSubmitMetrics,
        }) => {
          const completed = vi.fn();
          rootMessenger.subscribe(
            'ProfileMetricsController:proofReconciliationCompleted',
            completed,
          );
          registerAccounts([
            createMockAccount(address),
            createMockAccount(
              otherAddress,
              true,
              'Test Keyring',
              `entropy-${address}`,
            ),
          ]);
          mockFetchVerifiedAccounts.mockResolvedValue([]);
          mockFetchNonces.mockResolvedValue({
            [address]: 'nonce',
            [otherAddress]: 'nonce',
          });
          mockSignProof
            .mockRejectedValueOnce(new Error('private'))
            .mockResolvedValueOnce(proof);
          mockSubmitMetrics.mockRejectedValue(new HttpError(503, 'private'));
          vi.spyOn(console, 'error').mockImplementation(() => undefined);

          await controller._executePoll();

          expect(completed).toHaveBeenCalledExactlyOnceWith({
            outcome: 'failed',
            candidateCount: 2,
            missingCount: 2,
            proofCreatedCount: 1,
            proofSubmittedCount: 0,
            failures: [
              {
                stage: 'sign',
                errorCategory: 'signing_failed',
                namespace: 'eip155',
                accountCount: 1,
              },
              {
                stage: 'submit',
                errorCategory: 'http',
                httpStatus: 503,
                namespace: 'eip155',
                accountCount: 1,
              },
            ],
          });
        },
      );
    });

    it('counts only the attempted batch when an open circuit leaves later batches queued', async () => {
      await withController(
        {
          options: {
            state: {
              initialDelayEndTimestamp: 0,
              syncQueue: {
                [`entropy-${address}`]: [{ address, scopes: ['eip155:1'] }],
                [`entropy-${otherAddress}`]: [
                  { address: otherAddress, scopes: ['eip155:1'] },
                ],
              },
            },
          },
        },
        async ({
          controller,
          rootMessenger,
          registerAccounts,
          mockFetchNonces,
          mockSubmitMetrics,
        }) => {
          const completed = vi.fn();
          rootMessenger.subscribe(
            'ProfileMetricsController:syncQueueProcessed',
            completed,
          );
          registerAccounts([
            createMockAccount(address),
            createMockAccount(otherAddress),
          ]);
          mockFetchNonces.mockRejectedValue(new BrokenCircuitError());
          vi.spyOn(console, 'error').mockImplementation(() => undefined);

          await controller._executePoll();
          await controller._executePoll();

          expect(completed).toHaveBeenCalledTimes(2);
          expect(completed).toHaveBeenLastCalledWith({
            attemptedAccountCount: 1,
            proofEligibleAccountCount: 1,
            proofCreatedCount: 0,
            submittedAccountCount: 0,
            submittedWithProofsAccountCount: 0,
            failedAccountCount: 1,
            remainingAccountCount: 2,
            failures: [
              {
                stage: 'fetch_nonces',
                errorCategory: 'circuit_breaker',
                breakerStatus: 'open',
                namespace: 'eip155',
                accountCount: 1,
              },
            ],
          });
          expect(mockSubmitMetrics).not.toHaveBeenCalled();
          expect(mockFetchNonces).toHaveBeenCalledTimes(2);
        },
      );
    });

    it('groups shared submission failures by bounded namespaces, not scopes or identifiers', async () => {
      const accounts: AccountWithScopes[] = [
        { address: 'private-evm-1', scopes: ['eip155:1', 'eip155:137'] },
        { address: 'private-evm-2', scopes: ['eip155:1'] },
        { address: 'private-solana', scopes: ['solana:mainnet'] },
        { address: 'private-multiple', scopes: ['eip155:1', 'solana:mainnet'] },
        { address: 'private-unknown', scopes: ['private:chain'] },
        { address: 'private-empty', scopes: [] },
        { address: 'private-invalid', scopes: ['eip155:'] },
      ];
      await withController(
        {
          options: {
            state: {
              initialDelayEndTimestamp: 0,
              syncQueue: { null: accounts },
            },
          },
        },
        async ({ controller, rootMessenger, mockSubmitMetrics }) => {
          const completed = vi.fn();
          rootMessenger.subscribe(
            'ProfileMetricsController:syncQueueProcessed',
            completed,
          );
          mockSubmitMetrics.mockRejectedValue(new HttpError(503, 'private'));
          vi.spyOn(console, 'error').mockImplementation(() => undefined);

          await controller._executePoll();

          expect(completed).toHaveBeenCalledExactlyOnceWith({
            attemptedAccountCount: 7,
            proofEligibleAccountCount: 0,
            proofCreatedCount: 0,
            submittedAccountCount: 0,
            submittedWithProofsAccountCount: 0,
            failedAccountCount: 7,
            remainingAccountCount: 7,
            failures: [
              {
                stage: 'submit',
                errorCategory: 'http',
                httpStatus: 503,
                namespace: 'eip155',
                accountCount: 2,
              },
              {
                stage: 'submit',
                errorCategory: 'http',
                httpStatus: 503,
                namespace: 'solana',
                accountCount: 1,
              },
              {
                stage: 'submit',
                errorCategory: 'http',
                httpStatus: 503,
                namespace: 'multiple',
                accountCount: 1,
              },
              {
                stage: 'submit',
                errorCategory: 'http',
                httpStatus: 503,
                namespace: 'unknown',
                accountCount: 3,
              },
            ],
          });
          expect(JSON.stringify(completed.mock.calls)).not.toContain('private');
        },
      );
    });

    it('does not emit queue summaries on empty or opted-out ticks', async () => {
      await withController(
        async ({ controller, rootMessenger, assertUserOptedIn }) => {
          const completed = vi.fn();
          rootMessenger.subscribe(
            'ProfileMetricsController:syncQueueProcessed',
            completed,
          );
          await controller._executePoll();
          controller.skipInitialDelay();
          await controller._executePoll();
          assertUserOptedIn.mockReturnValue(false);
          await controller._executePoll();
          expect(completed).not.toHaveBeenCalled();
        },
      );
    });

    it('does not let queue subscribers interrupt recovery', async () => {
      await withController(
        {
          options: {
            state: {
              initialDelayEndTimestamp: 0,
              syncQueue: {
                null: [{ address: 'imported', scopes: ['eip155:1'] }],
              },
            },
          },
        },
        async ({
          controller,
          rootMessenger,
          registerAccounts,
          mockFetchVerifiedAccounts,
        }) => {
          rootMessenger.subscribe(
            'ProfileMetricsController:syncQueueProcessed',
            () => {
              throw new Error('subscriber');
            },
          );
          registerAccounts([createMockAccount(address)]);

          await controller._executePoll();

          expect(controller.state.syncQueue).toStrictEqual({});
          expect(mockFetchVerifiedAccounts).toHaveBeenCalledTimes(1);
        },
      );
    });

    it('summarizes queued account submissions separately from proof failures', async () => {
      await withController(
        {
          options: {
            state: {
              initialDelayEndTimestamp: 0,
              syncQueue: {
                [`entropy-${address}`]: [
                  { address, scopes: ['eip155:1'] },
                  { address: otherAddress, scopes: ['eip155:1'] },
                ],
                null: [{ address: 'imported', scopes: ['solana:mainnet'] }],
              },
            },
          },
        },
        async ({
          controller,
          rootMessenger,
          registerAccounts,
          mockFetchNonces,
          mockSignProof,
        }) => {
          const completed = vi.fn();
          rootMessenger.subscribe(
            'ProfileMetricsController:syncQueueProcessed',
            completed,
          );
          registerAccounts([
            createMockAccount(address),
            createMockAccount(
              otherAddress,
              true,
              'Test Keyring',
              `entropy-${address}`,
            ),
          ]);
          mockFetchNonces.mockResolvedValue({
            [address]: 'nonce',
            [otherAddress]: 'nonce',
          });
          mockSignProof
            .mockResolvedValueOnce(proof)
            .mockRejectedValueOnce(new Error('private'));
          vi.spyOn(console, 'error').mockImplementation(() => undefined);

          await controller._executePoll();
          await controller._executePoll();

          expect(completed).toHaveBeenCalledExactlyOnceWith({
            attemptedAccountCount: 3,
            proofEligibleAccountCount: 2,
            proofCreatedCount: 1,
            submittedAccountCount: 3,
            submittedWithProofsAccountCount: 1,
            failedAccountCount: 0,
            remainingAccountCount: 0,
            failures: [
              {
                stage: 'sign',
                errorCategory: 'signing_failed',
                namespace: 'eip155',
                accountCount: 1,
              },
            ],
          });
        },
      );
    });

    it.each([
      {
        stage: 'fetch_verified',
        error: new HttpError(401, 'private'),
        category: 'http',
        status: 401,
        counts: [null, null, null],
      },
      {
        stage: 'fetch_nonces',
        error: new HttpError(400, 'private'),
        category: 'http',
        status: 400,
        counts: [1, 0, 0],
      },
      {
        stage: 'fetch_nonces',
        error: new HttpError(503, 'private'),
        category: 'http',
        status: 503,
        counts: [1, null, 0],
      },
      {
        stage: 'fetch_nonces',
        error: new ProfileMetricsFetchError(new Error('private')),
        category: 'network',
        status: undefined,
        counts: [1, null, 0],
      },
      {
        stage: 'fetch_nonces',
        error: new BrokenCircuitError(),
        category: 'circuit_breaker',
        status: undefined,
        counts: [1, null, 0],
      },
      {
        stage: 'sign',
        error: new Error('private'),
        category: 'signing_failed',
        status: undefined,
        counts: [1, 0, 0],
      },
      {
        stage: 'submit',
        error: new HttpError(429, 'private'),
        category: 'http',
        status: 429,
        counts: [1, 1, 0],
      },
      {
        stage: 'fetch_verified',
        error: new Error('private'),
        category: 'unknown',
        status: undefined,
        counts: [null, null, null],
      },
    ] as const)(
      'publishes sanitized $stage failure diagnostics ($category)',
      async ({ stage, error, category, status, counts }) => {
        await withController(
          { options: { state: { initialDelayEndTimestamp: 0 } } },
          async ({
            controller,
            rootMessenger,
            registerAccounts,
            mockFetchVerifiedAccounts,
            mockFetchNonces,
            mockSignProof,
            mockSubmitMetrics,
          }) => {
            const completed =
              vi.fn<(result: ProofReconciliationResult) => void>();
            rootMessenger.subscribe(
              'ProfileMetricsController:proofReconciliationCompleted',
              completed,
            );
            registerAccounts([createMockAccount(address)]);
            mockFetchVerifiedAccounts.mockResolvedValue([]);
            mockFetchNonces.mockResolvedValue({ [address]: 'nonce' });
            mockSignProof.mockResolvedValue(proof);
            const operations = {
              fetch_verified: mockFetchVerifiedAccounts,
              fetch_nonces: mockFetchNonces,
              sign: mockSignProof,
              submit: mockSubmitMetrics,
            };
            operations[stage].mockRejectedValue(error);
            vi.spyOn(console, 'error').mockImplementation(() => undefined);

            await controller._executePoll();
            await controller._executePoll();

            const events = completed.mock.calls;
            expect(events).toHaveLength(1);
            expect(events[0]?.[0]).toMatchObject({
              outcome: 'failed',
              candidateCount: 1,
              failures: [
                expect.objectContaining({
                  stage,
                  errorCategory: category,
                  namespace: 'eip155',
                  accountCount: 1,
                }),
              ],
            });
            expect(events[0]?.[0].failures[0]?.httpStatus).toBe(status);
            expect(events[0]?.[0]).toMatchObject({
              missingCount: counts[0],
              proofCreatedCount: counts[1],
              proofSubmittedCount: counts[2],
            });
            expect(JSON.stringify(events)).not.toContain('private');
            expect(JSON.stringify(events)).not.toContain(address);
          },
        );
      },
    );

    it.each<{
      scenario: string;
      verified: { account: string; scopes: string[] }[];
      nonces: Record<string, string>;
      signedProofs: AccountOwnershipProof[];
      expected: Omit<ProofReconciliationResult, 'candidateCount'>;
    }>([
      {
        scenario: 'success',
        verified: [],
        nonces: { [address]: 'nonce', [otherAddress]: 'nonce' },
        signedProofs: [proof, proof],
        expected: {
          outcome: 'success',
          missingCount: 2,
          proofCreatedCount: 2,
          proofSubmittedCount: 2,
          failures: [],
        },
      },
      {
        scenario: 'no_work',
        verified: [
          { account: address, scopes: ['eip155:1'] },
          { account: otherAddress, scopes: ['eip155:1'] },
        ],
        nonces: {},
        signedProofs: [],
        expected: {
          outcome: 'no_work',
          missingCount: 0,
          proofCreatedCount: 0,
          proofSubmittedCount: 0,
          failures: [],
        },
      },
      {
        scenario: 'partial',
        verified: [],
        nonces: { [address]: 'nonce', [otherAddress]: 'nonce' },
        signedProofs: [proof],
        expected: {
          outcome: 'partial',
          missingCount: 2,
          proofCreatedCount: 1,
          proofSubmittedCount: 1,
          failures: [
            {
              stage: 'sign',
              errorCategory: 'signing_failed',
              namespace: 'eip155',
              accountCount: 1,
            },
          ],
        },
      },
      {
        scenario: 'missing_nonce',
        verified: [],
        nonces: {},
        signedProofs: [],
        expected: {
          outcome: 'failed',
          missingCount: 2,
          proofCreatedCount: 0,
          proofSubmittedCount: 0,
          failures: [
            {
              stage: 'fetch_nonces',
              errorCategory: 'unknown',
              namespace: 'eip155',
              accountCount: 2,
            },
          ],
        },
      },
      {
        scenario: 'all_signing_failed',
        verified: [],
        nonces: { [address]: 'nonce', [otherAddress]: 'nonce' },
        signedProofs: [],
        expected: {
          outcome: 'failed',
          missingCount: 2,
          proofCreatedCount: 0,
          proofSubmittedCount: 0,
          failures: [
            {
              stage: 'sign',
              errorCategory: 'signing_failed',
              namespace: 'eip155',
              accountCount: 2,
            },
          ],
        },
      },
    ])(
      'publishes accurate counts for $scenario',
      async ({ verified, nonces, signedProofs, expected }) => {
        await withController(
          { options: { state: { initialDelayEndTimestamp: 0 } } },
          async ({
            controller,
            rootMessenger,
            registerAccounts,
            mockFetchVerifiedAccounts,
            mockFetchNonces,
            mockSignProof,
          }) => {
            const completed =
              vi.fn<(result: ProofReconciliationResult) => void>();
            rootMessenger.subscribe(
              'ProfileMetricsController:proofReconciliationCompleted',
              completed,
            );
            registerAccounts([
              createMockAccount(address),
              createMockAccount(
                otherAddress,
                true,
                'Test Keyring',
                `entropy-${address}`,
              ),
            ]);
            mockFetchVerifiedAccounts.mockResolvedValue(verified);
            mockFetchNonces.mockResolvedValue(nonces);
            mockSignProof.mockRejectedValue(
              new Error('private signing failure'),
            );
            for (const signedProof of signedProofs) {
              mockSignProof.mockResolvedValueOnce(signedProof);
            }
            vi.spyOn(console, 'error').mockImplementation(() => undefined);

            await controller._executePoll();
            await controller._executePoll();

            expect(completed).toHaveBeenCalledExactlyOnceWith({
              candidateCount: 2,
              ...expected,
            });
          },
        );
      },
    );

    it('continues later batches when recovery fails or a telemetry subscriber throws', async () => {
      await withController(
        { options: { state: { initialDelayEndTimestamp: 0 } } },
        async ({
          controller,
          rootMessenger,
          registerAccounts,
          mockFetchVerifiedAccounts,
          mockFetchNonces,
          mockSignProof,
          mockSubmitMetrics,
        }) => {
          const results: ProofReconciliationResult[] = [];
          rootMessenger.subscribe(
            'ProfileMetricsController:proofReconciliationCompleted',
            (result) => {
              results.push(result);
              throw new Error('subscriber failed');
            },
          );
          registerAccounts([
            createMockAccount(address),
            createMockAccount(otherAddress),
          ]);
          mockFetchVerifiedAccounts
            .mockRejectedValueOnce(new Error('private'))
            .mockResolvedValue([]);
          mockFetchNonces.mockResolvedValue({ [otherAddress]: 'nonce' });
          mockSignProof.mockResolvedValue(proof);
          vi.spyOn(console, 'error').mockImplementation(() => undefined);

          await controller._executePoll();
          await controller._executePoll();

          expect(results.map(({ outcome }) => outcome)).toStrictEqual([
            'failed',
            'success',
          ]);
          expect(mockSubmitMetrics).toHaveBeenCalledTimes(1);
          expect(mockFetchVerifiedAccounts).toHaveBeenCalledTimes(2);
        },
      );
    });

    it.each([99, 600, 401.5, '401', Number.NaN, undefined])(
      'omits invalid HTTP status %s',
      async (httpStatus) => {
        await withController(
          { options: { state: { initialDelayEndTimestamp: 0 } } },
          async ({
            controller,
            rootMessenger,
            registerAccounts,
            mockFetchVerifiedAccounts,
          }) => {
            const completed =
              vi.fn<(result: ProofReconciliationResult) => void>();
            rootMessenger.subscribe(
              'ProfileMetricsController:proofReconciliationCompleted',
              completed,
            );
            registerAccounts([createMockAccount(address)]);
            mockFetchVerifiedAccounts.mockRejectedValue({
              httpStatus,
              message: 'private',
            });
            vi.spyOn(console, 'error').mockImplementation(() => undefined);

            await controller._executePoll();

            expect(completed).toHaveBeenCalledExactlyOnceWith({
              outcome: 'failed',
              candidateCount: 1,
              missingCount: null,
              proofCreatedCount: null,
              proofSubmittedCount: null,
              failures: [
                {
                  stage: 'fetch_verified',
                  errorCategory: 'unknown',
                  namespace: 'eip155',
                  accountCount: 1,
                },
              ],
            });
          },
        );
      },
    );

    it('recovers reported mnemonic accounts only once between unlocks, even with an empty queue', async () => {
      // Restoring the same persisted state must allow another attempt after restart.
      for (let boot = 0; boot < 2; boot++) {
        await withController(
          {
            options: {
              state: {
                initialDelayEndTimestamp: 0,
                reportedAccounts: [address],
              },
            },
          },
          async ({
            controller,
            registerAccounts,
            mockFetchVerifiedAccounts,
            mockFetchNonces,
            mockSignProof,
            mockSubmitMetrics,
          }) => {
            registerAccounts([
              createMockAccount(address),
              createMockAccount(otherAddress, false),
            ]);
            mockFetchVerifiedAccounts.mockResolvedValue([]);
            mockFetchNonces.mockResolvedValue({ [address]: 'nonce' });
            mockSignProof.mockResolvedValue(proof);

            await controller._executePoll();
            await controller._executePoll();

            expect(mockFetchVerifiedAccounts).toHaveBeenCalledExactlyOnceWith(
              `entropy-${address}`,
            );
            expect(mockSubmitMetrics).toHaveBeenCalledExactlyOnceWith({
              metametricsId: 'test-metrics-id',
              entropySourceId: `entropy-${address}`,
              accounts: [
                {
                  address,
                  scopes: ['eip155:1'],
                  accountSource: 'mnemonic',
                  proof,
                },
              ],
            });
            expect(controller.state.syncQueue).toStrictEqual({});
            expect(controller.state.reportedAccounts).toStrictEqual([address]);
          },
        );
      }
    });

    it('allows one new recovery attempt after unlocking again', async () => {
      await withController(
        {
          options: {
            state: {
              initialDelayEndTimestamp: 0,
              initialEnqueueCompleted: true,
              proofBackfillEnqueued: true,
              accountSourceBackfillEnqueued: true,
              reportedAccounts: [address],
            },
          },
        },
        async ({
          controller,
          rootMessenger,
          registerAccounts,
          mockFetchVerifiedAccounts,
        }) => {
          vi.spyOn(console, 'error').mockImplementation(() => undefined);
          vi.spyOn(controller, 'startPolling').mockImplementation(
            () => 'test-polling-token',
          );
          registerAccounts([createMockAccount(address)]);
          mockFetchVerifiedAccounts.mockRejectedValueOnce(
            new Error('unavailable'),
          );

          await controller._executePoll();
          await controller._executePoll();
          expect(mockFetchVerifiedAccounts).toHaveBeenCalledTimes(1);

          rootMessenger.publish('KeyringController:lock');
          rootMessenger.publish('KeyringController:unlock');
          await controller._executePoll();
          await controller._executePoll();

          expect(mockFetchVerifiedAccounts).toHaveBeenCalledTimes(2);
        },
      );
    });

    it('waits for local accounts before consuming the recovery attempt', async () => {
      await withController(
        {
          options: {
            state: { initialDelayEndTimestamp: 0, reportedAccounts: [address] },
          },
        },
        async ({
          controller,
          registerAccounts,
          mockFetchVerifiedAccounts,
          mockFetchNonces,
          mockSignProof,
          mockSubmitMetrics,
        }) => {
          await controller._executePoll();
          expect(mockFetchVerifiedAccounts).not.toHaveBeenCalled();
          expect(mockSubmitMetrics).not.toHaveBeenCalled();

          registerAccounts([createMockAccount(address)]);
          mockFetchVerifiedAccounts.mockResolvedValue([]);
          mockFetchNonces.mockResolvedValue({ [address]: 'nonce' });
          mockSignProof.mockResolvedValue(proof);

          await controller._executePoll();
          await controller._executePoll();

          expect(mockFetchVerifiedAccounts).toHaveBeenCalledTimes(1);
          expect(mockSubmitMetrics).toHaveBeenCalledTimes(1);
        },
      );
    });

    it.each([{ scopes: ['stellar:pubnet' as const] }, { scopes: [] }])(
      'ignores unusable verified account scopes ($scopes) and recovers missing proofs',
      async ({ scopes }) => {
        await withController(
          { options: { state: { initialDelayEndTimestamp: 0 } } },
          async ({
            controller,
            registerAccounts,
            mockFetchVerifiedAccounts,
            mockFetchNonces,
            mockSignProof,
            mockSubmitMetrics,
          }) => {
            const consoleErrorSpy = vi
              .spyOn(console, 'error')
              .mockImplementation(() => undefined);
            registerAccounts([createMockAccount(address)]);
            mockFetchVerifiedAccounts.mockResolvedValue([
              { account: 'unusable-account', scopes },
            ]);
            mockFetchNonces.mockResolvedValue({ [address]: 'nonce' });
            mockSignProof.mockResolvedValue(proof);

            await controller._executePoll();

            expect(mockSubmitMetrics).toHaveBeenCalledExactlyOnceWith({
              metametricsId: 'test-metrics-id',
              entropySourceId: `entropy-${address}`,
              accounts: [
                {
                  address,
                  scopes: ['eip155:1'],
                  accountSource: 'mnemonic',
                  proof,
                },
              ],
            });
            expect(consoleErrorSpy).not.toHaveBeenCalled();
          },
        );
      },
    );

    it('logs unexpected errors while canonicalizing verified accounts', async () => {
      await withController(
        { options: { state: { initialDelayEndTimestamp: 0 } } },
        async ({
          controller,
          registerAccounts,
          mockFetchVerifiedAccounts,
          mockSubmitMetrics,
        }) => {
          const error = new Error('Unexpected canonicalization failure');
          const consoleErrorSpy = vi
            .spyOn(console, 'error')
            .mockImplementation(() => undefined);
          const original = canonicalizeUtils.canonicalizeAddress;
          const spy = vi
            .spyOn(canonicalizeUtils, 'canonicalizeAddress')
            .mockImplementation(original)
            .mockImplementationOnce(original)
            .mockImplementationOnce(original)
            .mockImplementationOnce(() => {
              throw error;
            });
          registerAccounts([createMockAccount(address)]);
          mockFetchVerifiedAccounts.mockResolvedValue([
            { account: 'broken-address', scopes: ['eip155:0'] },
          ]);

          await controller._executePoll();

          expect(consoleErrorSpy).toHaveBeenCalledWith(
            expect.stringContaining('Failed to reconcile profile proofs'),
            error,
          );
          expect(mockSubmitMetrics).not.toHaveBeenCalled();
          spy.mockRestore();
        },
      );
    });

    it('allows reconciliation again after clearing state', async () => {
      await withController(
        { options: { state: { initialDelayEndTimestamp: 0 } } },
        async ({ controller, registerAccounts, mockFetchVerifiedAccounts }) => {
          registerAccounts([createMockAccount(address)]);

          await controller._executePoll();
          expect(mockFetchVerifiedAccounts).toHaveBeenCalledTimes(1);

          await controller.clearState();
          controller.skipInitialDelay();
          await controller._executePoll();
          await controller._executePoll();

          expect(mockFetchVerifiedAccounts).toHaveBeenCalledTimes(2);
        },
      );
    });

    it('recognizes lowercase verified EVM addresses and skips non-mnemonic accounts', async () => {
      await withController(
        { options: { state: { initialDelayEndTimestamp: 0 } } },
        async ({
          controller,
          registerAccounts,
          mockFetchVerifiedAccounts,
          mockFetchNonces,
          mockSubmitMetrics,
        }) => {
          registerAccounts([
            createMockAccount(address),
            createMockAccount(otherAddress, false),
          ]);
          mockFetchVerifiedAccounts.mockResolvedValue([
            { account: address.toLowerCase(), scopes: ['eip155:0'] },
          ]);

          await controller._executePoll();

          expect(mockFetchVerifiedAccounts).toHaveBeenCalledTimes(1);
          expect(mockFetchNonces).not.toHaveBeenCalled();
          expect(mockSubmitMetrics).not.toHaveBeenCalled();
        },
      );
    });

    it('skips mnemonic Stellar accounts because their proofs are unsupported', async () => {
      await withController(
        { options: { state: { initialDelayEndTimestamp: 0 } } },
        async ({
          controller,
          registerAccounts,
          mockFetchVerifiedAccounts,
          mockFetchNonces,
          mockSignProof,
          mockSubmitMetrics,
        }) => {
          registerAccounts([
            {
              ...createMockAccount('stellar-account'),
              type: 'stellar:account',
              scopes: ['stellar:pubnet'],
            },
          ]);

          await controller._executePoll();

          expect(mockFetchVerifiedAccounts).not.toHaveBeenCalled();
          expect(mockFetchNonces).not.toHaveBeenCalled();
          expect(mockSignProof).not.toHaveBeenCalled();
          expect(mockSubmitMetrics).not.toHaveBeenCalled();
        },
      );
    });

    it.each([
      { stage: 'fetch', nonceCalls: 0, submitCalls: 0 },
      { stage: 'nonces', nonceCalls: 1, submitCalls: 0 },
      { stage: 'sign', nonceCalls: 1, submitCalls: 0 },
      { stage: 'submit', nonceCalls: 1, submitCalls: 1 },
    ] as const)(
      'does not retry recovery after a $stage failure',
      async ({ stage, nonceCalls, submitCalls }) => {
        await withController(
          { options: { state: { initialDelayEndTimestamp: 0 } } },
          async ({
            controller,
            registerAccounts,
            mockFetchVerifiedAccounts,
            mockFetchNonces,
            mockSignProof,
            mockSubmitMetrics,
          }) => {
            vi.spyOn(console, 'error').mockImplementation(() => undefined);
            registerAccounts([createMockAccount(address)]);
            mockFetchVerifiedAccounts.mockResolvedValue([]);
            mockFetchNonces.mockResolvedValue({ [address]: 'nonce' });
            mockSignProof.mockResolvedValue(proof);
            const mocks = {
              fetch: mockFetchVerifiedAccounts,
              nonces: mockFetchNonces,
              sign: mockSignProof,
              submit: mockSubmitMetrics,
            };
            mocks[stage].mockRejectedValue(new TypeError('Failed to fetch'));

            await controller._executePoll();
            await controller._executePoll();

            expect(mockFetchVerifiedAccounts).toHaveBeenCalledTimes(1);
            expect(mockFetchNonces).toHaveBeenCalledTimes(nonceCalls);
            expect(mockSubmitMetrics).toHaveBeenCalledTimes(submitCalls);
            expect(controller.state.syncQueue).toStrictEqual({});
          },
        );
      },
    );

    it.each([{ scopes: ['invalid'] }])(
      'skips invalid verified account scopes and continues recovery: $scopes',
      async ({ scopes }) => {
        await withController(
          { options: { state: { initialDelayEndTimestamp: 0 } } },
          async ({
            controller,
            registerAccounts,
            mockFetchVerifiedAccounts,
            mockFetchNonces,
            mockSignProof,
            mockSubmitMetrics,
          }) => {
            vi.spyOn(console, 'error').mockImplementation(() => undefined);
            registerAccounts([createMockAccount(address)]);
            mockFetchVerifiedAccounts.mockResolvedValue([
              { account: address, scopes },
            ]);
            mockFetchNonces.mockResolvedValue({ [address]: 'nonce' });
            mockSignProof.mockResolvedValue(proof);

            await controller._executePoll();

            expect(mockSubmitMetrics).toHaveBeenCalledExactlyOnceWith({
              metametricsId: 'test-metrics-id',
              entropySourceId: `entropy-${address}`,
              accounts: [
                {
                  address,
                  scopes: ['eip155:1'],
                  accountSource: 'mnemonic',
                  proof,
                },
              ],
            });
          },
        );
      },
    );

    it('continues with other entropy sources after a failure', async () => {
      await withController(
        { options: { state: { initialDelayEndTimestamp: 0 } } },
        async ({
          controller,
          registerAccounts,
          mockFetchVerifiedAccounts,
          mockFetchNonces,
          mockSignProof,
          mockSubmitMetrics,
        }) => {
          vi.spyOn(console, 'error').mockImplementation(() => undefined);
          registerAccounts([
            createMockAccount(address),
            createMockAccount(otherAddress),
          ]);
          mockFetchVerifiedAccounts
            .mockRejectedValueOnce(new Error('unavailable'))
            .mockResolvedValue([]);
          mockFetchNonces.mockResolvedValue({ [otherAddress]: 'nonce' });
          mockSignProof.mockResolvedValue(proof);

          await controller._executePoll();

          expect(mockFetchVerifiedAccounts).toHaveBeenCalledTimes(2);
          expect(mockSubmitMetrics).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
              entropySourceId: `entropy-${otherAddress}`,
            }),
          );
        },
      );
    });

    it('waits for opt-in and the initial delay before consuming the attempt', async () => {
      await withController(
        { options: { state: { initialDelayEndTimestamp: Date.now() + 1000 } } },
        async ({
          controller,
          assertUserOptedIn,
          registerAccounts,
          mockFetchVerifiedAccounts,
        }) => {
          registerAccounts([createMockAccount(address)]);
          await controller._executePoll();
          expect(mockFetchVerifiedAccounts).not.toHaveBeenCalled();
          controller.skipInitialDelay();
          assertUserOptedIn.mockReturnValue(false);
          await controller._executePoll();
          expect(mockFetchVerifiedAccounts).not.toHaveBeenCalled();
          assertUserOptedIn.mockReturnValue(true);
          await controller._executePoll();
          expect(mockFetchVerifiedAccounts).toHaveBeenCalledTimes(1);
        },
      );
    });
  });

  describe('constructor subscriptions', () => {
    describe('when KeyringController:unlock is published', () => {
      it('starts polling immediately', async () => {
        await withController(
          { options: { assertUserOptedIn: () => true } },
          async ({ controller, rootMessenger }) => {
            const pollSpy = vi.spyOn(controller, 'startPolling');

            rootMessenger.publish('KeyringController:unlock');

            expect(pollSpy).toHaveBeenCalledTimes(1);
          },
        );
      });

      it('disables the initial delay if the user has opted in to profile metrics', async () => {
        await withController(
          { options: { assertUserOptedIn: () => true } },
          async ({ controller, rootMessenger }) => {
            rootMessenger.publish('KeyringController:unlock');

            expect(controller.state.initialDelayEndTimestamp).toBe(Date.now());
          },
        );
      });

      describe('when `initialEnqueueCompleted` is false (fresh install)', () => {
        it('enqueues existing accounts and flips both completion flags when the user has opted in', async () => {
          await withController(
            { options: { assertUserOptedIn: () => true } },
            async ({ controller, rootMessenger, registerAccounts }) => {
              registerAccounts([
                createMockAccount('0xAccount1'),
                createMockAccount('0xAccount2', false, KeyringTypes.simple),
              ]);

              rootMessenger.publish('KeyringController:unlock');
              // Wait for async operations to complete.
              await Promise.resolve();

              expect(controller.state.initialEnqueueCompleted).toBe(true);
              // Fresh installs satisfy the proof backfill in the same
              // enqueue — accounts are queued with proofs in mind from
              // the very first poll.
              expect(controller.state.proofBackfillEnqueued).toBe(true);
              expect(controller.state.accountSourceBackfillEnqueued).toBe(true);
              expect(controller.state.syncQueue).toStrictEqual({
                'entropy-0xAccount1': [
                  {
                    address: '0xAccount1',
                    scopes: ['eip155:1'],
                    accountSource: 'mnemonic',
                  },
                ],
                null: [
                  {
                    address: '0xAccount2',
                    scopes: ['eip155:1'],
                    accountSource: 'imported',
                  },
                ],
              });
            },
          );
        });

        it('enqueues canonical addresses', async () => {
          const checksummedAddress =
            '0x71C7656EC7ab88b098defB751B7401B5f6d8976F';
          await withController(
            async ({ controller, rootMessenger, registerAccounts }) => {
              registerAccounts([
                createMockAccount(checksummedAddress.toLowerCase()),
              ]);

              rootMessenger.publish('KeyringController:unlock');
              await Promise.resolve();

              expect(controller.state.syncQueue).toStrictEqual({
                [`entropy-${checksummedAddress.toLowerCase()}`]: [
                  {
                    address: checksummedAddress,
                    scopes: ['eip155:1'],
                    accountSource: 'mnemonic',
                  },
                ],
              });
            },
          );
        });

        it('does not enqueue or flip the flags when the user has not opted in', async () => {
          await withController(
            { options: { assertUserOptedIn: () => false } },
            async ({ controller, rootMessenger, registerAccounts }) => {
              registerAccounts([createMockAccount('0xAccount1')]);

              rootMessenger.publish('KeyringController:unlock');
              await Promise.resolve();

              expect(controller.state.initialEnqueueCompleted).toBe(false);
              expect(controller.state.proofBackfillEnqueued).toBe(false);
              expect(controller.state.syncQueue).toStrictEqual({});
            },
          );
        });

        it('does not re-enqueue accounts that were already reported', async () => {
          await withController(
            {
              options: {
                state: { reportedAccounts: ['0xAccount1'] },
              },
            },
            async ({ controller, rootMessenger, registerAccounts }) => {
              registerAccounts([
                createMockAccount('0xAccount1'),
                createMockAccount('0xAccount2'),
              ]);

              rootMessenger.publish('KeyringController:unlock');
              await Promise.resolve();

              expect(controller.state.syncQueue).toStrictEqual({
                'entropy-0xAccount2': [
                  {
                    address: '0xAccount2',
                    scopes: ['eip155:1'],
                    accountSource: 'mnemonic',
                  },
                ],
              });
            },
          );
        });

        it('enqueues accounts sharing a canonical address only once', async () => {
          const checksummedAddress =
            '0x71C7656EC7ab88b098defB751B7401B5f6d8976F';
          await withController(
            async ({ controller, rootMessenger, registerAccounts }) => {
              registerAccounts([
                createMockAccount(checksummedAddress.toLowerCase()),
                createMockAccount(checksummedAddress, false),
              ]);

              rootMessenger.publish('KeyringController:unlock');
              await Promise.resolve();

              expect(controller.state.syncQueue).toStrictEqual({
                [`entropy-${checksummedAddress.toLowerCase()}`]: [
                  {
                    address: checksummedAddress,
                    scopes: ['eip155:1'],
                    accountSource: 'mnemonic',
                  },
                ],
              });
            },
          );
        });

        it('groups all non-mnemonic accounts into a single batch, each tagged with its account source', async () => {
          await withController(
            async ({ controller, rootMessenger, registerAccounts }) => {
              registerAccounts([
                createMockAccount('0xHardware', false, KeyringTypes.ledger),
                createMockAccount('0xImported', false, KeyringTypes.simple),
                createMockAccount('0xSnap', false, KeyringTypes.snap),
                createMockAccount('0xUnknown', false, 'Custom Keyring'),
              ]);

              rootMessenger.publish('KeyringController:unlock');
              await Promise.resolve();

              expect(controller.state.syncQueue).toStrictEqual({
                null: [
                  {
                    address: '0xHardware',
                    scopes: ['eip155:1'],
                    accountSource: 'hardware',
                  },
                  {
                    address: '0xImported',
                    scopes: ['eip155:1'],
                    accountSource: 'imported',
                  },
                  {
                    address: '0xSnap',
                    scopes: ['eip155:1'],
                    accountSource: 'snap',
                  },
                  { address: '0xUnknown', scopes: ['eip155:1'] },
                ],
              });
            },
          );
        });
      });

      describe('when `initialEnqueueCompleted` is true', () => {
        it.each([{ assertUserOptedIn: true }, { assertUserOptedIn: false }])(
          'does not add existing accounts to the queue when `assertUserOptedIn` is $assertUserOptedIn',
          async ({ assertUserOptedIn }) => {
            await withController(
              {
                options: {
                  assertUserOptedIn: () => assertUserOptedIn,
                  state: {
                    initialEnqueueCompleted: true,
                    proofBackfillEnqueued: true,
                    accountSourceBackfillEnqueued: true,
                    reportedAccounts: ['0xAccount1', '0xAccount2'],
                  },
                },
              },
              async ({ controller, rootMessenger, registerAccounts }) => {
                registerAccounts([
                  createMockAccount('0xAccount1'),
                  createMockAccount('0xAccount2'),
                ]);

                rootMessenger.publish('KeyringController:unlock');
                // Wait for async operations to complete.
                await Promise.resolve();

                expect(controller.state.initialEnqueueCompleted).toBe(true);
                expect(controller.state.syncQueue).toStrictEqual({});
              },
            );
          },
        );
      });

      describe('when `proofBackfillEnqueued` is false (upgrade path)', () => {
        it('re-enqueues all known accounts and flips `proofBackfillEnqueued` to true when the user has opted in', async () => {
          await withController(
            {
              options: {
                assertUserOptedIn: () => true,
                // Existing user upgrading: they've already first-synced
                // (`initialEnqueueCompleted` true, persisted) but never had
                // proofs attached (`proofBackfillEnqueued` defaults to false).
                state: { initialEnqueueCompleted: true },
              },
            },
            async ({ controller, rootMessenger, registerAccounts }) => {
              registerAccounts([
                createMockAccount('0xAccount1'),
                createMockAccount('0xAccount2', false),
              ]);

              rootMessenger.publish('KeyringController:unlock');
              await Promise.resolve();

              expect(controller.state.proofBackfillEnqueued).toBe(true);
              expect(controller.state.syncQueue).toStrictEqual({
                'entropy-0xAccount1': [
                  {
                    address: '0xAccount1',
                    scopes: ['eip155:1'],
                    accountSource: 'mnemonic',
                  },
                ],
                null: [{ address: '0xAccount2', scopes: ['eip155:1'] }],
              });
            },
          );
        });

        it('does not enqueue or flip the flag when the user has not opted in', async () => {
          await withController(
            {
              options: {
                assertUserOptedIn: () => false,
                state: { initialEnqueueCompleted: true },
              },
            },
            async ({ controller, rootMessenger, registerAccounts }) => {
              registerAccounts([createMockAccount('0xAccount1')]);

              rootMessenger.publish('KeyringController:unlock');
              await Promise.resolve();

              expect(controller.state.proofBackfillEnqueued).toBe(false);
              expect(controller.state.syncQueue).toStrictEqual({});
            },
          );
        });

        it('does not duplicate accounts already pending in the queue (nonces are single-use)', async () => {
          await withController(
            {
              options: {
                assertUserOptedIn: () => true,
                state: {
                  initialEnqueueCompleted: true,
                  // Simulate an `accountAdded` event having queued one of
                  // the accounts between session start and this backfill.
                  syncQueue: {
                    'entropy-0xAccount1': [
                      { address: '0xAccount1', scopes: ['eip155:1'] },
                    ],
                  },
                },
              },
            },
            async ({ controller, rootMessenger, registerAccounts }) => {
              registerAccounts([
                createMockAccount('0xAccount1'),
                createMockAccount('0xAccount2'),
              ]);

              rootMessenger.publish('KeyringController:unlock');
              await Promise.resolve();

              expect(controller.state.proofBackfillEnqueued).toBe(true);
              expect(controller.state.syncQueue).toStrictEqual({
                'entropy-0xAccount1': [
                  {
                    address: '0xAccount1',
                    scopes: ['eip155:1'],
                    accountSource: 'mnemonic',
                  },
                ],
                'entropy-0xAccount2': [
                  {
                    address: '0xAccount2',
                    scopes: ['eip155:1'],
                    accountSource: 'mnemonic',
                  },
                ],
              });
            },
          );
        });
      });

      describe('when all backfills are complete', () => {
        it('does not re-enqueue accounts on subsequent unlocks', async () => {
          await withController(
            {
              options: {
                assertUserOptedIn: () => true,
                state: {
                  initialEnqueueCompleted: true,
                  proofBackfillEnqueued: true,
                  accountSourceBackfillEnqueued: true,
                  reportedAccounts: ['0xAccount1'],
                },
              },
            },
            async ({ controller, rootMessenger, registerAccounts }) => {
              registerAccounts([createMockAccount('0xAccount1')]);

              rootMessenger.publish('KeyringController:unlock');
              await Promise.resolve();

              expect(controller.state.syncQueue).toStrictEqual({});
            },
          );
        });
      });
    });

    describe('when KeyringController:lock is published', () => {
      it('stops polling', async () => {
        await withController(async ({ controller, rootMessenger }) => {
          const pollSpy = vi.spyOn(controller, 'stopAllPolling');

          rootMessenger.publish('KeyringController:lock');

          expect(pollSpy).toHaveBeenCalledTimes(1);
        });
      });
    });

    describe('when TransactionController:transactionSubmitted is published', () => {
      it('sets `initialDelayEndTimestamp` to current timestamp to skip the initial delay on the next poll', async () => {
        await withController(
          {
            options: {
              state: {
                initialDelayEndTimestamp:
                  Date.now() + DEFAULT_INITIAL_DELAY_DURATION,
              },
            },
          },
          async ({ controller, rootMessenger }) => {
            rootMessenger.publish(
              'TransactionController:transactionSubmitted',
              {
                // @ts-expect-error Transaction object not needed for this test
                foo: 'bar',
              },
            );

            expect(controller.state.initialDelayEndTimestamp).toBe(Date.now());
          },
        );
      });
    });

    describe('when AccountsController:accountAdded is published', () => {
      describe.each([
        { assertUserOptedIn: true },
        { assertUserOptedIn: false },
      ])(
        'when assertUserOptedIn is $assertUserOptedIn',
        ({ assertUserOptedIn }) => {
          it('adds the new account to the sync queue if the account has an entropy source id', async () => {
            await withController(
              { options: { assertUserOptedIn: () => assertUserOptedIn } },
              async ({ controller, rootMessenger }) => {
                const newAccount = createMockAccount('0xNewAccount');

                rootMessenger.publish(
                  'AccountsController:accountAdded',
                  newAccount,
                );
                // Wait for async operations to complete.
                await Promise.resolve();

                expect(controller.state.syncQueue).toStrictEqual({
                  'entropy-0xNewAccount': [
                    {
                      address: '0xNewAccount',
                      scopes: ['eip155:1'],
                      accountSource: 'mnemonic',
                    },
                  ],
                });
              },
            );
          });

          it('adds the new account to the sync queue under `null` if the account has no entropy source id', async () => {
            await withController(
              { options: { assertUserOptedIn: () => assertUserOptedIn } },
              async ({ controller, rootMessenger }) => {
                const newAccount = createMockAccount('0xNewAccount', false);

                rootMessenger.publish(
                  'AccountsController:accountAdded',
                  newAccount,
                );
                // Wait for async operations to complete.
                await Promise.resolve();

                expect(controller.state.syncQueue).toStrictEqual({
                  null: [{ address: '0xNewAccount', scopes: ['eip155:1'] }],
                });
              },
            );
          });

          it.each([
            { keyringType: KeyringTypes.qr, accountSource: 'hardware' },
            { keyringType: KeyringTypes.trezor, accountSource: 'hardware' },
            { keyringType: KeyringTypes.oneKey, accountSource: 'hardware' },
            { keyringType: KeyringTypes.ledger, accountSource: 'hardware' },
            { keyringType: KeyringTypes.lattice, accountSource: 'hardware' },
            { keyringType: KeyringTypes.simple, accountSource: 'imported' },
            { keyringType: KeyringTypes.snap, accountSource: 'snap' },
          ] as const)(
            'adds the new `$keyringType` account to the sync queue under `null` tagged with the `$accountSource` account source',
            async ({ keyringType, accountSource }) => {
              await withController(
                { options: { assertUserOptedIn: () => assertUserOptedIn } },
                async ({ controller, rootMessenger }) => {
                  const newAccount = createMockAccount(
                    '0xNewAccount',
                    false,
                    keyringType,
                  );

                  rootMessenger.publish(
                    'AccountsController:accountAdded',
                    newAccount,
                  );
                  await Promise.resolve();

                  expect(controller.state.syncQueue).toStrictEqual({
                    null: [
                      {
                        address: '0xNewAccount',
                        scopes: ['eip155:1'],
                        accountSource,
                      },
                    ],
                  });
                },
              );
            },
          );

          it('tags a mnemonic-backed Snap account as mnemonic', async () => {
            await withController(
              { options: { assertUserOptedIn: () => assertUserOptedIn } },
              async ({ controller, rootMessenger }) => {
                rootMessenger.publish(
                  'AccountsController:accountAdded',
                  createMockAccount('0xNewAccount', true, KeyringTypes.snap),
                );
                await Promise.resolve();

                expect(controller.state.syncQueue).toStrictEqual({
                  'entropy-0xNewAccount': [
                    {
                      address: '0xNewAccount',
                      scopes: ['eip155:1'],
                      accountSource: 'mnemonic',
                    },
                  ],
                });
              },
            );
          });

          it('adds the new account to the sync queue with its canonical address', async () => {
            const checksummedAddress =
              '0x71C7656EC7ab88b098defB751B7401B5f6d8976F';
            await withController(
              { options: { assertUserOptedIn: () => assertUserOptedIn } },
              async ({ controller, rootMessenger }) => {
                rootMessenger.publish(
                  'AccountsController:accountAdded',
                  createMockAccount(checksummedAddress.toLowerCase(), false),
                );
                await Promise.resolve();

                expect(controller.state.syncQueue).toStrictEqual({
                  null: [{ address: checksummedAddress, scopes: ['eip155:1'] }],
                });
              },
            );
          });

          it('adds the new account to the sync queue as-is and logs when its address cannot be canonicalized', async () => {
            const consoleErrorSpy = vi
              .spyOn(console, 'error')
              .mockImplementation(() => undefined);
            await withController(
              { options: { assertUserOptedIn: () => assertUserOptedIn } },
              async ({ controller, rootMessenger }) => {
                rootMessenger.publish('AccountsController:accountAdded', {
                  ...createMockAccount('0xNewAccount'),
                  scopes: [],
                });
                await Promise.resolve();

                expect(controller.state.syncQueue).toStrictEqual({
                  'entropy-0xNewAccount': [
                    {
                      address: '0xNewAccount',
                      scopes: [],
                      accountSource: 'mnemonic',
                    },
                  ],
                });
                expect(consoleErrorSpy).toHaveBeenCalledWith(
                  'Failed to canonicalize address for account id-0xNewAccount:',
                  new Error('Scope not found for account id-0xNewAccount'),
                );
              },
            );
          });

          it('adds the new account to the sync queue as-is without logging when its namespace is unsupported', async () => {
            const consoleErrorSpy = vi
              .spyOn(console, 'error')
              .mockImplementation(() => undefined);
            await withController(
              { options: { assertUserOptedIn: () => assertUserOptedIn } },
              async ({ controller, rootMessenger }) => {
                rootMessenger.publish('AccountsController:accountAdded', {
                  ...createMockAccount('cosmos1abc'),
                  scopes: ['cosmos:cosmoshub-4'],
                });
                await Promise.resolve();

                expect(controller.state.syncQueue).toStrictEqual({
                  'entropy-cosmos1abc': [
                    {
                      address: 'cosmos1abc',
                      scopes: ['cosmos:cosmoshub-4'],
                      accountSource: 'mnemonic',
                    },
                  ],
                });
                expect(consoleErrorSpy).not.toHaveBeenCalled();
              },
            );
          });

          it('does not enqueue an account whose canonical address has already been reported', async () => {
            const checksummedAddress =
              '0x71C7656EC7ab88b098defB751B7401B5f6d8976F';
            await withController(
              {
                options: {
                  assertUserOptedIn: () => assertUserOptedIn,
                  state: { reportedAccounts: [checksummedAddress] },
                },
              },
              async ({ controller, rootMessenger }) => {
                rootMessenger.publish(
                  'AccountsController:accountAdded',
                  createMockAccount(checksummedAddress.toLowerCase()),
                );
                await Promise.resolve();

                expect(controller.state.syncQueue).toStrictEqual({});
              },
            );
          });

          it('does not enqueue an account that is already queued', async () => {
            await withController(
              {
                options: {
                  assertUserOptedIn: () => assertUserOptedIn,
                  state: {
                    syncQueue: {
                      existing: [
                        {
                          address: '0xNewAccount',
                          scopes: ['eip155:1'],
                        },
                      ],
                    },
                  },
                },
              },
              async ({ controller, rootMessenger }) => {
                rootMessenger.publish(
                  'AccountsController:accountAdded',
                  createMockAccount('0xNewAccount'),
                );
                await Promise.resolve();

                expect(controller.state.syncQueue).toStrictEqual({
                  existing: [
                    {
                      address: '0xNewAccount',
                      scopes: ['eip155:1'],
                    },
                  ],
                });
              },
            );
          });

          it('appends distinct accounts to an existing batch', async () => {
            await withController(
              {
                options: {
                  assertUserOptedIn: () => assertUserOptedIn,
                  state: {
                    syncQueue: {
                      null: [{ address: '0xAccount1', scopes: ['eip155:1'] }],
                    },
                  },
                },
              },
              async ({ controller, rootMessenger }) => {
                rootMessenger.publish(
                  'AccountsController:accountAdded',
                  createMockAccount('0xAccount2', false, KeyringTypes.simple),
                );
                await Promise.resolve();

                expect(controller.state.syncQueue).toStrictEqual({
                  null: [
                    { address: '0xAccount1', scopes: ['eip155:1'] },
                    {
                      address: '0xAccount2',
                      scopes: ['eip155:1'],
                      accountSource: 'imported',
                    },
                  ],
                });
              },
            );
          });
        },
      );
    });

    describe('when AccountsController:accountRemoved is published', () => {
      it('removes the account from the sync queue if it exists there', async () => {
        const accounts: Record<string, AccountWithScopes[]> = {
          id1: [
            { address: '0xAccount1', scopes: ['eip155:1'] },
            { address: '0xAccount2', scopes: ['eip155:1'] },
          ],
          id2: [{ address: '0xAccount3', scopes: ['eip155:1'] }],
        };
        await withController(
          {
            options: { state: { syncQueue: accounts } },
          },
          async ({ controller, rootMessenger }) => {
            rootMessenger.publish(
              'AccountsController:accountRemoved',
              '0xAccount2',
            );
            // Wait for async operations to complete.
            await Promise.resolve();

            expect(controller.state.syncQueue).toStrictEqual({
              id1: [{ address: '0xAccount1', scopes: ['eip155:1'] }],
              id2: [{ address: '0xAccount3', scopes: ['eip155:1'] }],
            });
          },
        );
      });

      it('removes the key from the sync queue if it becomes empty after account removal', async () => {
        const accounts: Record<string, AccountWithScopes[]> = {
          id1: [{ address: '0xAccount1', scopes: ['eip155:1'] }],
          id2: [{ address: '0xAccount2', scopes: ['eip155:1'] }],
        };
        await withController(
          {
            options: { state: { syncQueue: accounts } },
          },
          async ({ controller, rootMessenger }) => {
            rootMessenger.publish(
              'AccountsController:accountRemoved',
              '0xAccount1',
            );
            // Wait for async operations to complete.
            await Promise.resolve();

            expect(controller.state.syncQueue).toStrictEqual({
              id2: [{ address: '0xAccount2', scopes: ['eip155:1'] }],
            });
          },
        );
      });

      it('does nothing if the account is not in the sync queue', async () => {
        const accounts: Record<string, AccountWithScopes[]> = {
          id1: [{ address: '0xAccount1', scopes: ['eip155:1'] }],
        };
        await withController(
          {
            options: { state: { syncQueue: accounts } },
          },
          async ({ controller, rootMessenger }) => {
            rootMessenger.publish(
              'AccountsController:accountRemoved',
              '0xAccount2',
            );

            expect(controller.state.syncQueue).toStrictEqual(accounts);
          },
        );
      });
    });
  });

  describe('skipInitialDelay', () => {
    it('sets the initial delay end timestamp to the current time', async () => {
      const pastTimestamp = Date.now() - 10000;
      await withController(
        {
          options: {
            state: { initialDelayEndTimestamp: pastTimestamp },
          },
        },
        async ({ controller }) => {
          controller.skipInitialDelay();

          expect(controller.state.initialDelayEndTimestamp).toBe(Date.now());
        },
      );
    });
  });

  describe('clearState', () => {
    const populatedState: ProfileMetricsControllerState = {
      profileMetricsSyncStatus: 'idle',
      initialDelayEndTimestamp: 0,
      initialEnqueueCompleted: true,
      proofBackfillEnqueued: true,
      accountSourceBackfillEnqueued: true,
      reportedAccounts: ['0xReported'],
      syncQueue: {
        id1: [{ address: '0xAccount1', scopes: ['eip155:1'] }],
      },
    };

    it('resets the state to its defaults', async () => {
      await withController(
        { options: { state: populatedState } },
        async ({ controller }) => {
          await controller.clearState();

          expect(controller.state).toStrictEqual(
            getDefaultProfileMetricsControllerState(),
          );
        },
      );
    });

    it('is exposed as a messenger action', async () => {
      await withController(
        { options: { state: populatedState } },
        async ({ controller, rootMessenger }) => {
          await rootMessenger.call('ProfileMetricsController:clearState');

          expect(controller.state).toStrictEqual(
            getDefaultProfileMetricsControllerState(),
          );
        },
      );
    });

    it('waits for an in-flight poll so it cannot write back to the cleared state', async () => {
      await withController(
        { options: { state: populatedState } },
        async ({ controller, mockSubmitMetrics }) => {
          let finishSubmit: () => void = () => undefined;
          mockSubmitMetrics.mockReturnValueOnce(
            new Promise<void>((resolve) => {
              finishSubmit = resolve;
            }),
          );
          const poll = controller._executePoll();
          await vi.waitFor(() => expect(mockSubmitMetrics).toHaveBeenCalled());

          const clear = controller.clearState();
          finishSubmit();
          await Promise.all([poll, clear]);

          expect(controller.state).toStrictEqual(
            getDefaultProfileMetricsControllerState(),
          );
        },
      );
    });
  });

  describe('_executePoll', () => {
    describe('when the user has not opted in to profile metrics', () => {
      it('does not process the sync queue', async () => {
        const accounts: Record<string, AccountWithScopes[]> = {
          id1: [{ address: '0xAccount1', scopes: ['eip155:1'] }],
        };
        await withController(
          {
            options: {
              assertUserOptedIn: () => false,
              state: { syncQueue: accounts },
            },
          },
          async ({ controller, mockSubmitMetrics }) => {
            await controller._executePoll();

            expect(mockSubmitMetrics).not.toHaveBeenCalled();
            expect(controller.state.syncQueue).toStrictEqual(accounts);
          },
        );
      });
    });

    describe('when the initial delay period has not ended', () => {
      it('does not process the sync queue', async () => {
        const accounts: Record<string, AccountWithScopes[]> = {
          id1: [{ address: '0xAccount1', scopes: ['eip155:1'] }],
        };
        await withController(
          {
            options: {
              state: {
                syncQueue: accounts,
              },
            },
          },
          async ({ controller, mockSubmitMetrics }) => {
            await controller._executePoll();

            expect(mockSubmitMetrics).not.toHaveBeenCalled();
            expect(controller.state.syncQueue).toStrictEqual(accounts);
          },
        );
      });
    });

    describe('when the user has opted in to profile metrics', () => {
      it('sets the correct default initial delay end timestamp if not set yet', async () => {
        await withController(async ({ controller }) => {
          await controller._executePoll();

          expect(controller.state.initialDelayEndTimestamp).toBe(
            Date.now() + DEFAULT_INITIAL_DELAY_DURATION,
          );
        });
      });

      it('sets a custom initial delay end timestamp if provided via options', async () => {
        const customDelay = 60_000;
        await withController(
          {
            options: {
              initialDelayDuration: customDelay,
            },
          },
          async ({ controller }) => {
            await controller._executePoll();

            expect(controller.state.initialDelayEndTimestamp).toBe(
              Date.now() + customDelay,
            );
          },
        );
      });

      it('retains the existing initial delay end timestamp if already set', async () => {
        const pastTimestamp = Date.now() - 10000;
        await withController(
          {
            options: {
              state: { initialDelayEndTimestamp: pastTimestamp },
            },
          },
          async ({ controller }) => {
            await controller._executePoll();

            expect(controller.state.initialDelayEndTimestamp).toBe(
              pastTimestamp,
            );
          },
        );
      });

      describe('when the initial delay period has ended', () => {
        it('only checks unlock and account state after reconciling an empty sync queue', async () => {
          await withController(
            {
              options: {
                state: { initialDelayEndTimestamp: 0 },
              },
            },
            async ({
              controller,
              messenger,
              mockSubmitMetrics,
              registerAccounts,
            }) => {
              registerAccounts([createMockAccount('hardware-account', false)]);
              const callSpy = vi.spyOn(messenger, 'call');

              await controller._executePoll();
              expect(callSpy).toHaveBeenCalledWith(
                'AccountsController:getState',
              );
              callSpy.mockClear();
              await controller._executePoll();

              expect(callSpy).toHaveBeenCalledTimes(2);
              expect(callSpy).toHaveBeenNthCalledWith(
                1,
                'KeyringController:isUnlocked',
              );
              expect(callSpy).toHaveBeenNthCalledWith(
                2,
                'AccountsController:getState',
              );
              expect(mockSubmitMetrics).not.toHaveBeenCalled();
            },
          );
        });

        it('processes the sync queue on each poll', async () => {
          const accounts: Record<string, AccountWithScopes[]> = {
            id1: [{ address: '0xAccount1', scopes: ['eip155:1'] }],
          };
          await withController(
            {
              options: {
                state: { syncQueue: accounts, initialDelayEndTimestamp: 0 },
              },
            },
            async ({ controller, getMetaMetricsId, mockSubmitMetrics }) => {
              await controller._executePoll();

              expect(mockSubmitMetrics).toHaveBeenCalledTimes(1);
              expect(mockSubmitMetrics).toHaveBeenCalledWith({
                metametricsId: getMetaMetricsId(),
                entropySourceId: 'id1',
                accounts: [{ address: '0xAccount1', scopes: ['eip155:1'] }],
              });
              expect(controller.state.syncQueue).toStrictEqual({});
            },
          );
        });

        it('processes the sync queue in batches grouped by entropySourceId', async () => {
          const accounts: Record<string, AccountWithScopes[]> = {
            id1: [
              { address: '0xAccount1', scopes: ['eip155:1'] },
              { address: '0xAccount2', scopes: ['eip155:1'] },
            ],
            id2: [{ address: '0xAccount3', scopes: ['eip155:1'] }],
            null: [{ address: '0xAccount4', scopes: ['eip155:1'] }],
          };
          await withController(
            {
              options: {
                state: { syncQueue: accounts, initialDelayEndTimestamp: 0 },
              },
            },
            async ({ controller, getMetaMetricsId, mockSubmitMetrics }) => {
              await controller._executePoll();

              expect(mockSubmitMetrics).toHaveBeenCalledTimes(3);
              expect(mockSubmitMetrics).toHaveBeenNthCalledWith(1, {
                metametricsId: getMetaMetricsId(),
                entropySourceId: 'id1',
                accounts: [
                  { address: '0xAccount1', scopes: ['eip155:1'] },
                  { address: '0xAccount2', scopes: ['eip155:1'] },
                ],
              });
              expect(mockSubmitMetrics).toHaveBeenNthCalledWith(2, {
                metametricsId: getMetaMetricsId(),
                entropySourceId: 'id2',
                accounts: [{ address: '0xAccount3', scopes: ['eip155:1'] }],
              });
              expect(mockSubmitMetrics).toHaveBeenNthCalledWith(3, {
                metametricsId: getMetaMetricsId(),
                entropySourceId: null,
                accounts: [{ address: '0xAccount4', scopes: ['eip155:1'] }],
              });
              expect(controller.state.syncQueue).toStrictEqual({});
            },
          );
        });

        it('skips one of the batches if the :submitMetrics call fails, but continues processing the rest', async () => {
          const accounts: Record<string, AccountWithScopes[]> = {
            id1: [{ address: '0xAccount1', scopes: ['eip155:1'] }],
            id2: [{ address: '0xAccount2', scopes: ['eip155:1'] }],
          };
          await withController(
            {
              options: {
                state: { syncQueue: accounts, initialDelayEndTimestamp: 0 },
              },
            },
            async ({ controller, getMetaMetricsId, mockSubmitMetrics }) => {
              const consoleErrorSpy = vi.spyOn(console, 'error');
              mockSubmitMetrics.mockImplementationOnce(() => {
                throw new Error('Network error');
              });

              await controller._executePoll();

              expect(mockSubmitMetrics).toHaveBeenCalledTimes(2);
              expect(mockSubmitMetrics).toHaveBeenNthCalledWith(1, {
                metametricsId: getMetaMetricsId(),
                entropySourceId: 'id1',
                accounts: [{ address: '0xAccount1', scopes: ['eip155:1'] }],
              });
              expect(mockSubmitMetrics).toHaveBeenNthCalledWith(2, {
                metametricsId: getMetaMetricsId(),
                entropySourceId: 'id2',
                accounts: [{ address: '0xAccount2', scopes: ['eip155:1'] }],
              });
              expect(controller.state.syncQueue).toStrictEqual({
                id1: [{ address: '0xAccount1', scopes: ['eip155:1'] }],
              });
              expect(controller.state.reportedAccounts).toStrictEqual([
                '0xAccount2',
              ]);
              expect(consoleErrorSpy).toHaveBeenCalledWith(
                'Failed to submit profile metrics for sync queue key id1:',
                expect.any(Error),
              );
            },
          );
        });

        it('stops processing the remaining batches when the circuit breaker is open', async () => {
          const accounts: Record<string, AccountWithScopes[]> = {
            id1: [{ address: '0xAccount1', scopes: ['eip155:1'] }],
            id2: [{ address: '0xAccount2', scopes: ['eip155:1'] }],
            id3: [{ address: '0xAccount3', scopes: ['eip155:1'] }],
          };
          await withController(
            {
              options: {
                state: { syncQueue: accounts, initialDelayEndTimestamp: 0 },
              },
            },
            async ({ controller, mockSubmitMetrics }) => {
              const consoleErrorSpy = vi.spyOn(console, 'error');
              mockSubmitMetrics.mockRejectedValue(new BrokenCircuitError());

              await controller._executePoll();

              expect(mockSubmitMetrics).toHaveBeenCalledTimes(1);
              expect(controller.state.syncQueue).toStrictEqual(accounts);
              expect(consoleErrorSpy).toHaveBeenCalledTimes(1);
            },
          );
        });

        describe('when a batch belongs to an entropy source that no longer has accounts', () => {
          it('drops the batch without submitting it and keeps the other batches', async () => {
            const liveAccount = createMockAccount('0xLive');
            const accounts: Record<string, AccountWithScopes[]> = {
              'entropy-0xLive': [{ address: '0xLive', scopes: ['eip155:1'] }],
              'stale-entropy': [{ address: '0xStale', scopes: ['eip155:1'] }],
              null: [{ address: '0xImported', scopes: ['eip155:1'] }],
            };
            await withController(
              {
                options: {
                  state: { syncQueue: accounts, initialDelayEndTimestamp: 0 },
                },
              },
              async ({ controller, mockSubmitMetrics, registerAccounts }) => {
                registerAccounts([liveAccount]);

                await controller._executePoll();

                expect(mockSubmitMetrics).toHaveBeenCalledTimes(2);
                expect(mockSubmitMetrics).not.toHaveBeenCalledWith(
                  expect.objectContaining({ entropySourceId: 'stale-entropy' }),
                );
                expect(controller.state.syncQueue).toStrictEqual({});
                expect(controller.state.reportedAccounts).toStrictEqual([
                  '0xLive',
                  '0xImported',
                ]);
              },
            );
          });

          it('does not drop the batch when no accounts are loaded yet', async () => {
            const accounts: Record<string, AccountWithScopes[]> = {
              id1: [{ address: '0xAccount1', scopes: ['eip155:1'] }],
            };
            await withController(
              {
                options: {
                  state: { syncQueue: accounts, initialDelayEndTimestamp: 0 },
                },
              },
              async ({ controller, mockSubmitMetrics }) => {
                mockSubmitMetrics.mockRejectedValue(new Error('Network error'));

                await controller._executePoll();

                expect(mockSubmitMetrics).toHaveBeenCalledTimes(1);
                expect(controller.state.syncQueue).toStrictEqual(accounts);
              },
            );
          });
        });

        describe('proof of ownership wiring', () => {
          const createProofAccount = (
            address: string,
            withEntropy = true,
            keyringType = 'Test Keyring',
          ): InternalAccount =>
            createMockAccount(address, withEntropy, keyringType, 'id1');

          it('fetches nonces and signs proofs for queued accounts, matching them against live accounts by canonical address', async () => {
            const checksummedAddress =
              '0x71C7656EC7ab88b098defB751B7401B5f6d8976F';
            const lowercased = checksummedAddress.toLowerCase();
            const accounts: Record<string, AccountWithScopes[]> = {
              id1: [{ address: checksummedAddress, scopes: ['eip155:1'] }],
            };
            await withController(
              {
                options: {
                  state: { syncQueue: accounts, initialDelayEndTimestamp: 0 },
                },
              },
              async ({
                controller,
                getMetaMetricsId,
                mockSubmitMetrics,
                mockFetchNonces,
                mockSignProof,
                registerAccounts,
              }) => {
                registerAccounts([createProofAccount(lowercased)]);
                mockFetchNonces.mockResolvedValueOnce({
                  [checksummedAddress]: 'nonce-1',
                });
                mockSignProof.mockResolvedValueOnce({
                  nonce: 'nonce-1',
                  signature: '0xdeadbeef',
                });

                await controller._executePoll();

                expect(mockFetchNonces).toHaveBeenCalledWith({
                  identifiers: [checksummedAddress],
                  entropySourceId: 'id1',
                });
                expect(mockSignProof).toHaveBeenCalledWith({
                  account: expect.objectContaining({ address: lowercased }),
                  nonce: 'nonce-1',
                });
                expect(mockSubmitMetrics).toHaveBeenCalledWith({
                  metametricsId: getMetaMetricsId(),
                  entropySourceId: 'id1',
                  accounts: [
                    {
                      address: checksummedAddress,
                      scopes: ['eip155:1'],
                      proof: { nonce: 'nonce-1', signature: '0xdeadbeef' },
                    },
                  ],
                });
                expect(controller.state.syncQueue).toStrictEqual({});
              },
            );
          });

          it('submits the non-mnemonic batch without an entropy source ID or proofs and records its accounts as reported', async () => {
            const address = '0x71C7656EC7ab88b098defB751B7401B5f6d8976F';
            const accounts: Record<string, AccountWithScopes[]> = {
              null: [
                { address, scopes: ['eip155:1'], accountSource: 'hardware' },
                {
                  address: '0xImported',
                  scopes: ['eip155:1'],
                  accountSource: 'imported',
                },
                {
                  address: '0xSnap',
                  scopes: ['eip155:1'],
                  accountSource: 'snap',
                },
                // Persisted by a version that did not tag sources.
                { address: '0xLegacy', scopes: ['eip155:1'] },
              ],
            };
            await withController(
              {
                options: {
                  state: { syncQueue: accounts, initialDelayEndTimestamp: 0 },
                },
              },
              async ({
                controller,
                getMetaMetricsId,
                mockSubmitMetrics,
                mockFetchNonces,
                mockSignProof,
                registerAccounts,
              }) => {
                registerAccounts([
                  createProofAccount(address, false, KeyringTypes.ledger),
                ]);

                await controller._executePoll();

                expect(mockFetchNonces).not.toHaveBeenCalled();
                expect(mockSignProof).not.toHaveBeenCalled();
                expect(mockSubmitMetrics).toHaveBeenCalledWith({
                  metametricsId: getMetaMetricsId(),
                  entropySourceId: null,
                  accounts: accounts.null,
                });
                expect(controller.state.syncQueue).toStrictEqual({});
                expect(controller.state.reportedAccounts).toStrictEqual([
                  address,
                  '0xImported',
                  '0xSnap',
                  '0xLegacy',
                ]);
              },
            );
          });

          it('does not record the same reported address twice', async () => {
            await withController(
              {
                options: {
                  state: {
                    syncQueue: {
                      id1: [{ address: '0xAccount1', scopes: ['eip155:1'] }],
                    },
                    reportedAccounts: ['0xAccount1'],
                    initialDelayEndTimestamp: 0,
                  },
                },
              },
              async ({ controller }) => {
                await controller._executePoll();

                expect(controller.state.reportedAccounts).toStrictEqual([
                  '0xAccount1',
                ]);
              },
            );
          });

          it('matches queued bech32 Bitcoin addresses against the lowercased live account address before fetching the nonce', async () => {
            const mixedCase = 'BC1QAR0SRRR7XFKVY5L643LYDNW9RE59GTZZWF5MDQ';
            const canonical = mixedCase.toLowerCase();
            const accounts: Record<string, AccountWithScopes[]> = {
              id1: [
                {
                  address: canonical,
                  scopes: ['bip122:000000000019d6689c085ae165831e93'],
                },
              ],
            };
            await withController(
              {
                options: {
                  state: { syncQueue: accounts, initialDelayEndTimestamp: 0 },
                },
              },
              async ({
                controller,
                mockSubmitMetrics,
                mockFetchNonces,
                mockSignProof,
                registerAccounts,
              }) => {
                const btcAccount: InternalAccount = {
                  ...createProofAccount(mixedCase),
                  scopes: ['bip122:000000000019d6689c085ae165831e93'],
                };
                registerAccounts([btcAccount]);
                mockFetchNonces.mockResolvedValueOnce({ [canonical]: 'n-btc' });
                mockSignProof.mockResolvedValueOnce({
                  nonce: 'n-btc',
                  signature: '0xbtcsig',
                });

                await controller._executePoll();

                expect(mockFetchNonces).toHaveBeenCalledWith({
                  identifiers: [canonical],
                  entropySourceId: 'id1',
                });
                expect(
                  mockSubmitMetrics.mock.calls[0][0].accounts[0],
                ).toStrictEqual({
                  address: canonical,
                  scopes: ['bip122:000000000019d6689c085ae165831e93'],
                  proof: { nonce: 'n-btc', signature: '0xbtcsig' },
                });
              },
            );
          });

          it('de-duplicates identifiers when the same address is queued twice', async () => {
            const address = '0x71C7656EC7ab88b098defB751B7401B5f6d8976F';
            const lowercased = address.toLowerCase();
            const accounts: Record<string, AccountWithScopes[]> = {
              id1: [
                { address, scopes: ['eip155:1'] },
                { address, scopes: ['eip155:1'] },
              ],
            };
            await withController(
              {
                options: {
                  state: { syncQueue: accounts, initialDelayEndTimestamp: 0 },
                },
              },
              async ({
                controller,
                mockFetchNonces,
                mockSignProof,
                registerAccounts,
              }) => {
                registerAccounts([createProofAccount(lowercased)]);
                mockFetchNonces.mockResolvedValueOnce({ [address]: 'n' });
                mockSignProof.mockResolvedValue({
                  nonce: 'n',
                  signature: '0xsig',
                });

                await controller._executePoll();

                expect(mockFetchNonces).toHaveBeenCalledWith({
                  identifiers: [address],
                  entropySourceId: 'id1',
                });
              },
            );
          });

          it('submits accounts whose namespace is unsupported as-is, without consulting nonce/sign', async () => {
            const cosmosAddress = 'cosmos1abc';
            const accounts: Record<string, AccountWithScopes[]> = {
              id1: [{ address: cosmosAddress, scopes: ['cosmos:cosmoshub-4'] }],
            };
            await withController(
              {
                options: {
                  state: { syncQueue: accounts, initialDelayEndTimestamp: 0 },
                },
              },
              async ({
                controller,
                getMetaMetricsId,
                mockSubmitMetrics,
                mockFetchNonces,
                mockSignProof,
                registerAccounts,
              }) => {
                registerAccounts([
                  {
                    ...createProofAccount(cosmosAddress),
                    scopes: ['cosmos:cosmoshub-4'],
                  },
                ]);

                await controller._executePoll();

                expect(mockFetchNonces).not.toHaveBeenCalled();
                expect(mockSignProof).not.toHaveBeenCalled();
                expect(mockSubmitMetrics).toHaveBeenCalledWith({
                  metametricsId: getMetaMetricsId(),
                  entropySourceId: 'id1',
                  accounts: [
                    {
                      address: cosmosAddress,
                      scopes: ['cosmos:cosmoshub-4'],
                    },
                  ],
                });
              },
            );
          });

          it('logs and submits without proof when the account scope is not a valid CAIP-2 chain ID', async () => {
            const address = '0xMalformed';
            const accounts: Record<string, AccountWithScopes[]> = {
              id1: [
                {
                  address,
                  scopes: ['garbage' as `${string}:${string}`],
                },
              ],
            };
            await withController(
              {
                options: {
                  state: { syncQueue: accounts, initialDelayEndTimestamp: 0 },
                },
              },
              async ({
                controller,
                mockSubmitMetrics,
                mockFetchNonces,
                registerAccounts,
              }) => {
                const consoleErrorSpy = vi
                  .spyOn(console, 'error')
                  .mockImplementation(() => undefined);
                registerAccounts([
                  {
                    ...createProofAccount(address),
                    scopes: ['garbage' as `${string}:${string}`],
                  },
                ]);

                await controller._executePoll();

                expect(mockFetchNonces).not.toHaveBeenCalled();
                expect(mockSubmitMetrics).toHaveBeenCalledWith(
                  expect.objectContaining({
                    accounts: [
                      {
                        address,
                        scopes: ['garbage'],
                      },
                    ],
                  }),
                );
                expect(consoleErrorSpy).toHaveBeenCalledWith(
                  `Failed to canonicalize address for account id-${address}:`,
                  expect.any(Error),
                );
              },
            );
          });

          it('submits accounts that are no longer in AccountsController state as-is, without consulting nonce/sign', async () => {
            const accounts: Record<string, AccountWithScopes[]> = {
              id1: [
                {
                  address: '0xRemoved',
                  scopes: ['eip155:1'],
                },
              ],
            };
            await withController(
              {
                options: {
                  state: { syncQueue: accounts, initialDelayEndTimestamp: 0 },
                },
              },
              async ({
                controller,
                getMetaMetricsId,
                mockSubmitMetrics,
                mockFetchNonces,
                mockSignProof,
              }) => {
                // AccountsController is intentionally empty: the account
                // was removed between enqueue and poll.

                await controller._executePoll();

                expect(mockFetchNonces).not.toHaveBeenCalled();
                expect(mockSignProof).not.toHaveBeenCalled();
                expect(mockSubmitMetrics).toHaveBeenCalledWith({
                  metametricsId: getMetaMetricsId(),
                  entropySourceId: 'id1',
                  accounts: [{ address: '0xRemoved', scopes: ['eip155:1'] }],
                });
              },
            );
          });

          it.each([
            new BrokenCircuitError(),
            new HttpError(503, 'unavailable'),
            new HttpError(429, 'rate limited'),
            new ProfileMetricsFetchError(new TypeError('Failed to fetch')),
          ])(
            'keeps the batch queued when nonce fetching fails transiently: %s',
            async (error) => {
              const address = '0x71C7656EC7ab88b098defB751B7401B5f6d8976F';
              const syncQueue: Record<string, AccountWithScopes[]> = {
                id1: [{ address, scopes: ['eip155:1'] }],
              };
              await withController(
                {
                  options: {
                    state: { syncQueue, initialDelayEndTimestamp: 0 },
                  },
                },
                async ({
                  controller,
                  registerAccounts,
                  mockFetchNonces,
                  mockSubmitMetrics,
                }) => {
                  vi.spyOn(console, 'error').mockImplementation(
                    () => undefined,
                  );
                  registerAccounts([createProofAccount(address)]);
                  mockFetchNonces.mockRejectedValue(error);

                  await controller._executePoll();

                  expect(mockSubmitMetrics).not.toHaveBeenCalled();
                  expect(controller.state.syncQueue).toStrictEqual(syncQueue);
                  expect(controller.state.reportedAccounts).toStrictEqual([]);
                },
              );
            },
          );

          it.each([
            new Error('Nonce failure'),
            new TypeError('Authentication bug'),
          ])(
            'submits accounts without proofs and logs other nonce failures: %s',
            async (error) => {
              const address = '0x71C7656EC7ab88b098defB751B7401B5f6d8976F';
              const accounts: Record<string, AccountWithScopes[]> = {
                id1: [{ address, scopes: ['eip155:1'] }],
              };
              await withController(
                {
                  options: {
                    state: { syncQueue: accounts, initialDelayEndTimestamp: 0 },
                  },
                },
                async ({
                  controller,
                  mockSubmitMetrics,
                  mockFetchNonces,
                  mockSignProof,
                  registerAccounts,
                }) => {
                  const consoleErrorSpy = vi
                    .spyOn(console, 'error')
                    .mockImplementation(() => undefined);
                  registerAccounts([createProofAccount(address.toLowerCase())]);
                  mockFetchNonces.mockRejectedValueOnce(error);

                  await controller._executePoll();

                  expect(mockSignProof).not.toHaveBeenCalled();
                  expect(mockSubmitMetrics).toHaveBeenCalledWith(
                    expect.objectContaining({
                      entropySourceId: 'id1',
                      accounts: [{ address, scopes: ['eip155:1'] }],
                    }),
                  );
                  expect(consoleErrorSpy).toHaveBeenCalledWith(
                    'Failed to fetch proof-of-ownership nonces for entropy source ID id1:',
                    expect.any(Error),
                  );
                  // Batch is dropped from the queue on a successful submit.
                  expect(controller.state.syncQueue).toStrictEqual({});
                },
              );
            },
          );

          it('submits the account without proof when the nonce response omits its identifier', async () => {
            const address = '0x71C7656EC7ab88b098defB751B7401B5f6d8976F';
            const accounts: Record<string, AccountWithScopes[]> = {
              id1: [{ address, scopes: ['eip155:1'] }],
            };
            await withController(
              {
                options: {
                  state: { syncQueue: accounts, initialDelayEndTimestamp: 0 },
                },
              },
              async ({
                controller,
                mockSubmitMetrics,
                mockFetchNonces,
                mockSignProof,
                registerAccounts,
              }) => {
                registerAccounts([createProofAccount(address.toLowerCase())]);
                mockFetchNonces.mockResolvedValueOnce({});

                await controller._executePoll();

                expect(mockSignProof).not.toHaveBeenCalled();
                expect(mockSubmitMetrics).toHaveBeenCalledWith(
                  expect.objectContaining({
                    accounts: [{ address, scopes: ['eip155:1'] }],
                  }),
                );
              },
            );
          });

          it('attaches proofs for the successful accounts and submits the rejected one without a proof when sign throws', async () => {
            const goodAddress = '0x71C7656EC7ab88b098defB751B7401B5f6d8976F';
            const badAddress = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
            const goodLower = goodAddress.toLowerCase();
            const badLower = badAddress.toLowerCase();
            const accounts: Record<string, AccountWithScopes[]> = {
              id1: [
                { address: goodAddress, scopes: ['eip155:1'] },
                { address: badAddress, scopes: ['eip155:1'] },
              ],
            };
            await withController(
              {
                options: {
                  state: { syncQueue: accounts, initialDelayEndTimestamp: 0 },
                },
              },
              async ({
                controller,
                mockSubmitMetrics,
                mockFetchNonces,
                mockSignProof,
                registerAccounts,
              }) => {
                const consoleErrorSpy = vi
                  .spyOn(console, 'error')
                  .mockImplementation(() => undefined);
                registerAccounts([
                  createProofAccount(goodLower),
                  createProofAccount(badLower),
                ]);
                mockFetchNonces.mockResolvedValueOnce({
                  [goodAddress]: 'n-good',
                  [badAddress]: 'n-bad',
                });
                mockSignProof.mockImplementation(async ({ account }) => {
                  if (account.address === goodLower) {
                    return { nonce: 'n-good', signature: '0xgood' };
                  }
                  throw new Error('Method not found: signProofOfOwnership');
                });

                await controller._executePoll();

                expect(mockSubmitMetrics).toHaveBeenCalledWith(
                  expect.objectContaining({
                    accounts: [
                      {
                        address: goodAddress,
                        scopes: ['eip155:1'],
                        proof: { nonce: 'n-good', signature: '0xgood' },
                      },
                      { address: badAddress, scopes: ['eip155:1'] },
                    ],
                  }),
                );
                expect(consoleErrorSpy).toHaveBeenCalledWith(
                  `Failed to sign proof of ownership for account id-${badLower}:`,
                  expect.any(Error),
                );
              },
            );
          });

          it('keeps the batch in the queue when submitMetrics fails after proofs have been signed', async () => {
            const address = '0x71C7656EC7ab88b098defB751B7401B5f6d8976F';
            const accounts: Record<string, AccountWithScopes[]> = {
              id1: [{ address, scopes: ['eip155:1'] }],
            };
            await withController(
              {
                options: {
                  state: { syncQueue: accounts, initialDelayEndTimestamp: 0 },
                },
              },
              async ({
                controller,
                mockSubmitMetrics,
                mockFetchNonces,
                mockSignProof,
                registerAccounts,
              }) => {
                vi.spyOn(console, 'error').mockImplementation(() => undefined);
                registerAccounts([createProofAccount(address.toLowerCase())]);
                mockFetchNonces.mockResolvedValueOnce({ [address]: 'n' });
                mockSignProof.mockResolvedValueOnce({
                  nonce: 'n',
                  signature: '0xsig',
                });
                mockSubmitMetrics.mockRejectedValueOnce(new Error('500'));

                await controller._executePoll();

                expect(controller.state.syncQueue).toStrictEqual(accounts);
              },
            );
          });

          it('scopes each fetchNonces call to its entropy-source batch when processing multiple groups', async () => {
            const address1 = '0x71C7656EC7ab88b098defB751B7401B5f6d8976F';
            const address2 = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
            const accounts: Record<string, AccountWithScopes[]> = {
              id1: [{ address: address1, scopes: ['eip155:1'] }],
              id2: [{ address: address2, scopes: ['eip155:1'] }],
            };
            await withController(
              {
                options: {
                  state: { syncQueue: accounts, initialDelayEndTimestamp: 0 },
                },
              },
              async ({
                controller,
                mockFetchNonces,
                mockSignProof,
                registerAccounts,
              }) => {
                registerAccounts([
                  createProofAccount(address1.toLowerCase()),
                  createMockAccount(
                    address2.toLowerCase(),
                    true,
                    'Test Keyring',
                    'id2',
                  ),
                ]);
                mockFetchNonces.mockImplementation(async ({ identifiers }) =>
                  Object.fromEntries(identifiers.map((id) => [id, `n-${id}`])),
                );
                mockSignProof.mockImplementation(async ({ nonce }) => ({
                  nonce,
                  signature: '0xsig',
                }));

                await controller._executePoll();

                expect(mockFetchNonces).toHaveBeenCalledTimes(2);
                expect(mockFetchNonces).toHaveBeenNthCalledWith(1, {
                  identifiers: [address1],
                  entropySourceId: 'id1',
                });
                expect(mockFetchNonces).toHaveBeenNthCalledWith(2, {
                  identifiers: [address2],
                  entropySourceId: 'id2',
                });
              },
            );
          });

          it('only attaches proofs to the candidate accounts in a mixed batch, leaving the rest untouched', async () => {
            const evmAddress = '0x71C7656EC7ab88b098defB751B7401B5f6d8976F';
            const cosmosAddress = 'cosmos1abc';
            const accounts: Record<string, AccountWithScopes[]> = {
              id1: [
                { address: evmAddress, scopes: ['eip155:1'] },
                { address: cosmosAddress, scopes: ['cosmos:cosmoshub-4'] },
              ],
            };
            await withController(
              {
                options: {
                  state: { syncQueue: accounts, initialDelayEndTimestamp: 0 },
                },
              },
              async ({
                controller,
                mockSubmitMetrics,
                mockFetchNonces,
                mockSignProof,
                registerAccounts,
              }) => {
                registerAccounts([
                  createProofAccount(evmAddress.toLowerCase()),
                  {
                    ...createProofAccount(cosmosAddress),
                    scopes: ['cosmos:cosmoshub-4'],
                  },
                ]);
                mockFetchNonces.mockResolvedValueOnce({ [evmAddress]: 'n' });
                mockSignProof.mockResolvedValueOnce({
                  nonce: 'n',
                  signature: '0xsig',
                });

                await controller._executePoll();

                expect(mockFetchNonces).toHaveBeenCalledWith({
                  identifiers: [evmAddress],
                  entropySourceId: 'id1',
                });
                expect(mockSignProof).toHaveBeenCalledTimes(1);
                expect(mockSubmitMetrics).toHaveBeenCalledWith(
                  expect.objectContaining({
                    accounts: [
                      {
                        address: evmAddress,
                        scopes: ['eip155:1'],
                        proof: { nonce: 'n', signature: '0xsig' },
                      },
                      {
                        address: cosmosAddress,
                        scopes: ['cosmos:cosmoshub-4'],
                      },
                    ],
                  }),
                );
              },
            );
          });

          it('submits the account as-is when its live scopes list is empty', async () => {
            const address = '0x71C7656EC7ab88b098defB751B7401B5f6d8976F';
            const accounts: Record<string, AccountWithScopes[]> = {
              id1: [{ address, scopes: ['eip155:1'] }],
            };
            await withController(
              {
                options: {
                  state: { syncQueue: accounts, initialDelayEndTimestamp: 0 },
                },
              },
              async ({
                controller,
                mockSubmitMetrics,
                mockFetchNonces,
                registerAccounts,
              }) => {
                // Cover the defensive guard that fires when a live account
                // ends up with an empty scopes array between enqueue and poll.
                const consoleErrorSpy = vi
                  .spyOn(console, 'error')
                  .mockImplementation(() => undefined);
                registerAccounts([
                  {
                    ...createProofAccount(address),
                    scopes: [],
                  },
                ]);

                await controller._executePoll();

                expect(mockFetchNonces).not.toHaveBeenCalled();
                expect(mockSubmitMetrics).toHaveBeenCalledWith(
                  expect.objectContaining({
                    accounts: [
                      {
                        address,
                        scopes: ['eip155:1'],
                      },
                    ],
                  }),
                );
                expect(consoleErrorSpy).toHaveBeenCalledWith(
                  `Failed to canonicalize address for account id-${address}:`,
                  new Error(`Scope not found for account id-${address}`),
                );
              },
            );
          });

          it('does not log when the unsupported namespace surfaces as ProofUnsupportedNamespaceError', async () => {
            const cosmosAddress = 'cosmos1abc';
            const accounts: Record<string, AccountWithScopes[]> = {
              id1: [{ address: cosmosAddress, scopes: ['cosmos:cosmoshub-4'] }],
            };
            await withController(
              {
                options: {
                  state: { syncQueue: accounts, initialDelayEndTimestamp: 0 },
                },
              },
              async ({ controller, registerAccounts }) => {
                const consoleErrorSpy = vi
                  .spyOn(console, 'error')
                  .mockImplementation(() => undefined);
                registerAccounts([
                  {
                    ...createProofAccount(cosmosAddress),
                    scopes: ['cosmos:cosmoshub-4'],
                  },
                ]);
                // Sanity check that the error class is exported alongside the
                // helper that throws it (consumers depend on it for catch
                // narrowing).
                expect(ProofUnsupportedNamespaceError.name).toBe(
                  'ProofUnsupportedNamespaceError',
                );

                await controller._executePoll();

                expect(consoleErrorSpy).not.toHaveBeenCalled();
              },
            );
          });
        });
      });
    });
  });

  describe('metadata', () => {
    it('includes expected state in debug snapshots', async () => {
      await withController(
        { options: { state: { initialDelayEndTimestamp: 10 } } },
        ({ controller }) => {
          expect(
            deriveStateFromMetadata(
              controller.state,
              controller.metadata,
              'includeInDebugSnapshot',
            ),
          ).toMatchInlineSnapshot(`
            {
              "accountSourceBackfillEnqueued": false,
              "initialDelayEndTimestamp": 10,
              "initialEnqueueCompleted": false,
              "proofBackfillEnqueued": false,
            }
          `);
        },
      );
    });

    it('includes expected state in state logs', async () => {
      await withController(
        { options: { state: { initialDelayEndTimestamp: 10 } } },
        ({ controller }) => {
          expect(
            deriveStateFromMetadata(
              controller.state,
              controller.metadata,
              'includeInStateLogs',
            ),
          ).toMatchInlineSnapshot(`
            {
              "accountSourceBackfillEnqueued": false,
              "initialDelayEndTimestamp": 10,
              "initialEnqueueCompleted": false,
              "proofBackfillEnqueued": false,
              "reportedAccounts": [],
              "syncQueue": {},
            }
          `);
        },
      );
    });

    it('persists expected state', async () => {
      await withController(
        { options: { state: { initialDelayEndTimestamp: 10 } } },
        ({ controller }) => {
          expect(
            deriveStateFromMetadata(
              controller.state,
              controller.metadata,
              'persist',
            ),
          ).toMatchInlineSnapshot(`
            {
              "accountSourceBackfillEnqueued": false,
              "initialDelayEndTimestamp": 10,
              "initialEnqueueCompleted": false,
              "proofBackfillEnqueued": false,
              "reportedAccounts": [],
              "syncQueue": {},
            }
          `);
        },
      );
    });

    it('exposes expected state to UI', async () => {
      await withController(({ controller }) => {
        expect(
          deriveStateFromMetadata(
            controller.state,
            controller.metadata,
            'usedInUi',
          ),
        ).toMatchInlineSnapshot(`
          {
            "profileMetricsSyncStatus": "idle",
          }
        `);
      });
    });
  });
});

/**
 * The type of the messenger populated with all external actions and events
 * required by the controller under test.
 */
type RootMessenger = Messenger<
  MockAnyNamespace,
  MessengerActions<ProfileMetricsControllerMessenger>,
  MessengerEvents<ProfileMetricsControllerMessenger>
>;

/**
 * The callback that `withController` calls.
 */
type WithControllerCallback<ReturnValue> = (payload: {
  controller: ProfileMetricsController;
  rootMessenger: RootMessenger;
  messenger: ProfileMetricsControllerMessenger;
  assertUserOptedIn: Mock<() => boolean>;
  getMetaMetricsId: Mock<() => string>;
  mockIsUnlocked: Mock<() => boolean>;
  mockSubmitMetrics: Mock<
    (request: ProfileMetricsSubmitMetricsRequest) => Promise<void>
  >;
  mockFetchNonces: Mock<
    (
      request: ProfileMetricsFetchNoncesRequest,
    ) => Promise<Record<string, string>>
  >;
  mockFetchVerifiedAccounts: Mock<
    (
      entropySourceId: string,
    ) => Promise<{ account: string; scopes: string[] }[]>
  >;
  mockSignProof: Mock<
    (request: ProofOfOwnershipSignRequest) => Promise<AccountOwnershipProof>
  >;
  registerAccounts: (accounts: InternalAccount[]) => void;
}) => Promise<ReturnValue> | ReturnValue;

/**
 * The options bag that `withController` takes.
 */
type WithControllerOptions = {
  options: Partial<ConstructorParameters<typeof ProfileMetricsController>[0]>;
};

/**
 * Constructs the messenger populated with all external actions and events
 * required by the controller under test.
 *
 * @returns The root messenger.
 */
function getRootMessenger(): RootMessenger {
  return new Messenger({ namespace: MOCK_ANY_NAMESPACE });
}

/**
 * Constructs the messenger for the controller under test.
 *
 * @param rootMessenger - The root messenger, with all external actions and
 * events required by the controller's messenger.
 * @returns The controller-specific messenger.
 */
function getMessenger(
  rootMessenger: RootMessenger,
): ProfileMetricsControllerMessenger {
  const messenger: ProfileMetricsControllerMessenger = new Messenger({
    namespace: 'ProfileMetricsController',
    parent: rootMessenger,
  });
  rootMessenger.delegate({
    messenger,
    actions: [
      'AccountsController:getState',
      'KeyringController:isUnlocked',
      'ProfileMetricsService:submitMetrics',
      'ProfileMetricsService:fetchNonces',
      'ProfileMetricsService:fetchVerifiedAccounts',
      'ProofOfOwnershipService:sign',
    ],
    events: [
      'KeyringController:unlock',
      'KeyringController:lock',
      'AccountsController:accountAdded',
      'AccountsController:accountRemoved',
      'TransactionController:transactionSubmitted',
    ],
  });
  return messenger;
}

/**
 * Wrap tests for the controller under test by ensuring that the controller is
 * created ahead of time and then safely destroyed afterward as needed.
 *
 * @param args - Either a function, or an options bag + a function. The options
 * bag contains arguments for the controller constructor. All constructor
 * arguments are optional and will be filled in with defaults in as needed
 * (including `messenger`). The function is called with the new
 * controller, root messenger, and controller messenger.
 * @returns The same return value as the given function.
 */
async function withController<ReturnValue>(
  ...args:
    | [WithControllerCallback<ReturnValue>]
    | [WithControllerOptions, WithControllerCallback<ReturnValue>]
): Promise<ReturnValue> {
  const [{ options = {} }, testFunction] =
    args.length === 2 ? args : [{}, args[0]];
  const mockSubmitMetrics = vi.fn().mockResolvedValue(undefined);
  const mockFetchNonces = vi.fn().mockResolvedValue({});
  const mockSignProof = vi
    .fn()
    .mockRejectedValue(new Error('mockSignProof not configured for this test'));
  const mockAssertUserOptedIn = vi.fn().mockReturnValue(true);
  const mockGetMetaMetricsId = vi.fn().mockReturnValue('test-metrics-id');
  const mockIsUnlocked = vi.fn().mockReturnValue(true);

  // Default to an empty `AccountsController` state so existing tests that
  // do not exercise the proof-signing path keep the no-proof, submit-raw
  // behavior they were written against.
  const accountsByAddress = new Map<string, InternalAccount>();
  const accountsById = new Map<string, InternalAccount>();
  const registerAccounts = (accounts: InternalAccount[]): void => {
    for (const account of accounts) {
      accountsByAddress.set(account.address, account);
      accountsById.set(account.id, account);
    }
  };
  const mockFetchVerifiedAccounts = vi.fn().mockImplementation(async () =>
    Array.from(accountsById.values(), (account) => ({
      account: account.address,
      scopes: account.scopes,
    })),
  );

  const rootMessenger = getRootMessenger();
  rootMessenger.registerActionHandler(
    'KeyringController:isUnlocked',
    mockIsUnlocked,
  );
  rootMessenger.registerActionHandler(
    'ProfileMetricsService:submitMetrics',
    mockSubmitMetrics,
  );
  rootMessenger.registerActionHandler(
    'ProfileMetricsService:fetchNonces',
    mockFetchNonces,
  );
  rootMessenger.registerActionHandler(
    'ProfileMetricsService:fetchVerifiedAccounts',
    mockFetchVerifiedAccounts,
  );
  rootMessenger.registerActionHandler(
    'ProofOfOwnershipService:sign',
    mockSignProof,
  );
  rootMessenger.registerActionHandler('AccountsController:getState', () => ({
    internalAccounts: {
      accounts: Object.fromEntries(accountsById),
      selectedAccount: accountsById.keys().next().value ?? '',
    },
    accountIdByAddress: Object.fromEntries(
      Array.from(accountsByAddress.entries(), ([address, account]) => [
        address,
        account.id,
      ]),
    ),
  }));
  const messenger = getMessenger(rootMessenger);
  const controller = new ProfileMetricsController({
    messenger,
    assertUserOptedIn: mockAssertUserOptedIn,
    getMetaMetricsId: mockGetMetaMetricsId,
    ...options,
  });

  return await testFunction({
    controller,
    rootMessenger,
    messenger,
    assertUserOptedIn: mockAssertUserOptedIn,
    getMetaMetricsId: mockGetMetaMetricsId,
    mockIsUnlocked,
    mockSubmitMetrics,
    mockFetchNonces,
    mockSignProof,
    registerAccounts,
    mockFetchVerifiedAccounts,
  });
}
