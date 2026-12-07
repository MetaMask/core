import type { ExchangeClient } from '@nktkas/hyperliquid';

import { createInternalGuardedHyperLiquidClient } from '../internal/guardedHyperLiquidClient.js';

export type GuardedExchangeHooks = {
  beforeSign?: () => Promise<void>;
  onExchangeResult?: (
    outcome: { answer: unknown } | { error: unknown },
  ) => void;
};

/**
 * Create an operation-local SDK client with a fence after signing and before
 * transport dispatch. The shared client and transport remain unchanged.
 *
 * @param client - Captured SDK client, including wallet and nonce configuration.
 * @param beforeDispatch - Authoritative operation precondition.
 * @param onDispatchRefused - Reports the exact signed exchange payload when
 * the precondition refuses dispatch.
 * @param hooks - Optional signer fence and observer for actual venue results.
 * @returns A client whose writes are fenced at the transport boundary.
 */
export function createGuardedHyperLiquidClient(
  client: ExchangeClient,
  beforeDispatch: () => Promise<void>,
  onDispatchRefused?: (payload: unknown) => void,
  hooks?: GuardedExchangeHooks,
): ExchangeClient {
  return createInternalGuardedHyperLiquidClient(
    client,
    beforeDispatch,
    onDispatchRefused,
    hooks
      ? {
          beforeSign: hooks.beforeSign,
          onExchangeResult: hooks.onExchangeResult,
        }
      : undefined,
  );
}
