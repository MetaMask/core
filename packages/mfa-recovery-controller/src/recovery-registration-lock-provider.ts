import type { Messenger } from '@metamask/messenger';
import type {
  AuthenticationControllerGetBearerTokenAction,
  AuthenticationControllerRefreshCanonicalProfileIdAction,
} from '@metamask/profile-sync-controller/auth';
import { isObject } from '@metamask/utils';

import { decodeTokenPayload } from './auth-controller-token.js';
import { ConfirmedLeaseInterruptedError, MfaRecoveryError } from './errors.js';
import { LEASE_DURATION_BUFFER_SECONDS } from './recovery-lease.js';
import type { RecoveryLease, RecoveryLockProvider } from './types.js';

const LEASE_REUSE_THRESHOLD_SECONDS = 15;

export type RecoveryRegistrationLockProviderMessenger = Messenger<
  'RecoveryRegistrationLockProvider',
  | AuthenticationControllerGetBearerTokenAction
  | AuthenticationControllerRefreshCanonicalProfileIdAction
>;

export type RecoveryRegistrationLockProviderOptions = {
  /** Recovery registration service origin. */
  baseUrl: string;
  messenger: RecoveryRegistrationLockProviderMessenger;
  fetch: typeof globalThis.fetch;
  /** Abort on backgrounding; return a new signal on foregrounding. */
  getRecoverySignal?: () => AbortSignal;
};

/**
 * Holds the recovery lease in the registration service, which keys it by the
 * bearer token's `sub`.
 */
export class RecoveryRegistrationLockProvider implements RecoveryLockProvider {
  readonly #baseUrl: string;

  readonly #messenger: RecoveryRegistrationLockProviderMessenger;

  readonly #fetch: typeof globalThis.fetch;

  readonly #getRecoverySignal: (() => AbortSignal) | undefined;

  #cachedLease:
    | { lockId: string; lease: RecoveryLease; signal: AbortSignal | undefined }
    | undefined;

  #pendingOperation: Promise<void> = Promise.resolve();

  /**
   * @param options - Provider options.
   * @param options.baseUrl - Recovery registration service origin.
   * @param options.messenger - Messenger for refreshing Auth and getting a bearer token.
   * @param options.fetch - Fetch implementation.
   * @param options.getRecoverySignal - Optional current foreground signal.
   */
  constructor(options: RecoveryRegistrationLockProviderOptions) {
    this.#baseUrl = options.baseUrl.replace(/\/$/u, '');
    this.#messenger = options.messenger;
    this.#fetch = options.fetch;
    this.#getRecoverySignal = options.getRecoverySignal;
  }

  /**
   * @param lockId - Persisted lock ID; reuse it when retrying.
   * @param requiredSeconds - Duration a cached lease must cover. Omit to renew.
   * @returns The confirmed lease.
   */
  async acquire(
    lockId: string,
    requiredSeconds?: number,
  ): Promise<RecoveryLease> {
    const signal = this.#getRecoverySignal?.();
    return await this.#runInOrder(
      async () => await this.#acquire(lockId, requiredSeconds, signal),
    );
  }

  /** @param lockId - Held lease. */
  async release(lockId: string): Promise<void> {
    await this.#runInOrder(async () => {
      // A failed response does not tell us whether the lease was released.
      this.#cachedLease = undefined;
      const token = await this.#messenger.call(
        'AuthenticationController:getBearerToken',
      );
      await this.#request('DELETE', `/${encodeURIComponent(lockId)}`, token);
    });
  }

  async #acquire(
    lockId: string,
    requiredSeconds: number | undefined,
    signal: AbortSignal | undefined,
  ): Promise<RecoveryLease> {
    assertRecoveryActive(signal);
    if (requiredSeconds === undefined) {
      return await this.#acquireFreshLease(lockId, signal);
    }

    const reuseThreshold = Math.max(
      LEASE_REUSE_THRESHOLD_SECONDS,
      requiredSeconds + LEASE_DURATION_BUFFER_SECONDS,
    );
    const cached = this.#cachedLease;
    if (
      cached?.lockId === lockId &&
      cached.signal === signal &&
      cached.lease.remainingSeconds() > reuseThreshold
    ) {
      const { profileId } = await this.#getBearer();
      assertRecoveryActive(signal);
      if (
        profileId === cached.lease.profileId &&
        cached.lease.remainingSeconds() > reuseThreshold
      ) {
        return cached.lease;
      }
    }

    return await this.#acquireFreshLease(lockId, signal);
  }

  async #acquireFreshLease(
    lockId: string,
    signal: AbortSignal | undefined,
  ): Promise<RecoveryLease> {
    this.#cachedLease = undefined;
    const canonicalProfileId = await this.#messenger.call(
      'AuthenticationController:refreshCanonicalProfileId',
    );
    const { token, profileId } = await this.#getBearer();
    assertRecoveryActive(signal);
    if (profileId !== canonicalProfileId) {
      throw new MfaRecoveryError(
        'Recovery lock bearer does not match the canonical profile',
        'recovery_lock_unavailable',
      );
    }
    // Start before the POST so time spent in transit counts against the lease.
    const wallStartedAt = Date.now();
    const monotonicStartedAt = performance.now();
    const response = await this.#request('POST', '', token, {
      lock_id: lockId,
    });
    const body: unknown = await response.json().catch(() => undefined);
    if (signal?.aborted) {
      throw new ConfirmedLeaseInterruptedError();
    }
    const expiresIn = parseLeaseLifetime(body);
    const lease: RecoveryLease = {
      profileId,
      remainingSeconds: () => {
        assertRecoveryActive(signal);
        if (this.#cachedLease?.lease !== lease) {
          throw new MfaRecoveryError(
            'Recovery lease is no longer valid',
            'recovery_lock_unavailable',
          );
        }
        // Wall time counts sleep; monotonic time guards against clock rollback.
        const elapsedMs = Math.max(
          Date.now() - wallStartedAt,
          performance.now() - monotonicStartedAt,
        );
        return expiresIn - elapsedMs / 1000;
      },
    };
    this.#cachedLease = { lockId, lease, signal };
    return lease;
  }

  async #getBearer(): Promise<{ token: string; profileId: string }> {
    const token = await this.#messenger.call(
      'AuthenticationController:getBearerToken',
    );
    // The registration service verifies the signature and keys the lease by sub.
    const claims = decodeTokenPayload(token);
    const profileId = isObject(claims) ? claims.sub : undefined;
    if (typeof profileId !== 'string' || profileId.trim() === '') {
      throw new MfaRecoveryError(
        'Recovery lock bearer has no profile',
        'recovery_lock_unavailable',
      );
    }
    return { token, profileId };
  }

  async #request(
    method: 'POST' | 'DELETE',
    path: string,
    token: string,
    body?: { lock_id: string },
  ): Promise<Response> {
    const response = await this.#fetch(
      `${this.#baseUrl}/recovery/lock${path}`,
      {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      },
    );
    if (!response.ok) {
      throw new MfaRecoveryError(
        `Recovery lock returned ${response.status}`,
        response.status === 409
          ? 'recovery_lock_conflict'
          : 'recovery_lock_unavailable',
      );
    }
    return response;
  }

  // A release must not overtake an acquire that can still update the cache.
  async #runInOrder<Result>(operation: () => Promise<Result>): Promise<Result> {
    const result = this.#pendingOperation.then(operation);
    this.#pendingOperation = result.then(
      () => undefined,
      () => undefined,
    );
    return await result;
  }
}

/**
 * @param signal - The foreground session that acquired the lease.
 * @throws If the app entered the background.
 */
function assertRecoveryActive(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw new MfaRecoveryError(
      'Recovery lease was interrupted',
      'recovery_lock_unavailable',
    );
  }
}

/**
 * @param body - The decoded lease response.
 * @returns The lease lifetime in seconds.
 * @throws If the lifetime is missing or invalid.
 */
function parseLeaseLifetime(body: unknown): number {
  const expiresIn = isObject(body) ? body.expires_in : undefined;
  if (
    typeof expiresIn !== 'number' ||
    !Number.isSafeInteger(expiresIn) ||
    expiresIn <= 0
  ) {
    throw new MfaRecoveryError(
      'Recovery lease lifetime is missing or invalid',
      'recovery_lock_unavailable',
    );
  }
  return expiresIn;
}
