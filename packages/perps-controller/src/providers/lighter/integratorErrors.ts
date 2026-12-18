import type { PerpsErrorCode } from '../../perpsErrorCodes.js';

/**
 * The integrator approval's L1 signature covers a nonce that a venue write
 * consumed while the prompt was open: the signed approval can no longer be
 * dispatched, so nothing was sent. Retryable on the next approval kick.
 */
export class LighterIntegratorApprovalSupersededError extends Error {
  constructor() {
    super(
      'Lighter integrator approval superseded: a venue write used its nonce while the signature was pending',
    );
    this.name = 'LighterIntegratorApprovalSupersededError';
  }
}

/**
 * An order from an account on a MetaMask tier could not resolve the
 * integrator attribution the venue requires on those tiers (62012), so it
 * fails locally before signing. Carries the same structured code a venue
 * refusal of that condition maps to, so consumers share one error mapping.
 */
export class LighterIntegratorAttributionError extends Error {
  readonly code: PerpsErrorCode;

  constructor(reason: string, code: PerpsErrorCode) {
    super(`MetaMask tier order requires integrator attribution: ${reason}`);
    this.name = 'LighterIntegratorAttributionError';
    this.code = code;
  }
}

/**
 * The local MetaMask-tier attribution failure anywhere in the cause chain
 * (callers wrap the signing section's error before it reaches a result).
 *
 * @param error - Caught failure.
 * @returns The attribution error, or undefined for anything else.
 */
export const findIntegratorAttributionError = (
  error: unknown,
): LighterIntegratorAttributionError | undefined => {
  let current: unknown = error;
  for (let depth = 0; current instanceof Error && depth < 8; depth += 1) {
    if (current instanceof LighterIntegratorAttributionError) {
      return current;
    }
    current = current.cause;
  }
  return undefined;
};
