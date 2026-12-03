import { MfaRecoveryError } from './errors.js';
import type { RecoveryLease } from './types.js';

export const LEASE_DURATION_BUFFER_SECONDS = 1;

/**
 * @param lease - The confirmed lease.
 * @param profileId - The profile requesting the write.
 * @throws If the confirmed lease belongs to another profile.
 */
export function assertRecoveryLeaseProfile(
  lease: RecoveryLease,
  profileId: string,
): void {
  if (lease.profileId !== profileId) {
    throw new MfaRecoveryError(
      'Recovery lease is for another profile',
      'recovery_lock_unavailable',
    );
  }
}

/**
 * @param remainingSeconds - Time left on the lease.
 * @param requiredSeconds - Duration the lease must cover.
 * @returns Whether the lease covers the required duration and buffer.
 * @throws If either duration is invalid.
 */
export function checkLeaseDuration(
  remainingSeconds: number,
  requiredSeconds: number,
): boolean {
  if (
    !Number.isFinite(remainingSeconds) ||
    !Number.isSafeInteger(requiredSeconds) ||
    requiredSeconds <= 0
  ) {
    throw new MfaRecoveryError(
      'Recovery lease duration is invalid',
      'recovery_lock_unavailable',
    );
  }
  return remainingSeconds > requiredSeconds + LEASE_DURATION_BUFFER_SECONDS;
}
