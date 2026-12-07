import { ExchangeClient } from '@nktkas/hyperliquid';

import { createGuardedHyperLiquidClient } from '../utils/guardedHyperLiquidClient.js';
import type { GuardedExchangeHooks } from '../utils/guardedHyperLiquidClient.js';

export type InternalGuardedExchangeHooks = GuardedExchangeHooks & {
  /**
   * Final synchronous check run in the same turn as `transport.request`
   * immediately after `beforeDispatch` resolves. Returning `false` retries
   * `beforeDispatch` up to a bounded limit before refusing dispatch.
   */
  beforeRequestSync?: () => boolean;
  /**
   * Invoked synchronously immediately before `transport.request('exchange', ...)`
   * is called, after signing and all pre-dispatch guards have passed.
   */
  onBeforeTransportDispatch?: () => void;
};

const transportDispatchTrackedClients = new WeakSet<ExchangeClient>();

/**
 * Returns whether an exchange client was wrapped with an internal
 * `onBeforeTransportDispatch` observer so callers can distinguish local
 * pre-transport refusals from post-dispatch transport uncertainty.
 *
 * @param client - Exchange client to inspect.
 * @returns `true` when transport dispatch invocation is tracked on `client`.
 */
export function isTransportDispatchTracked(client: ExchangeClient): boolean {
  return transportDispatchTrackedClients.has(client);
}

/**
 * Create an internal operation-local SDK client with optional synchronous
 * pre-dispatch verification and transport-dispatch observation, without
 * expanding the public `createGuardedHyperLiquidClient` utility contract.
 *
 * @param client - Captured SDK client, including wallet and nonce configuration.
 * @param beforeDispatch - Authoritative operation precondition.
 * @param onDispatchRefused - Reports the exact signed exchange payload when
 * the precondition refuses dispatch.
 * @param hooks - Optional signer fence, synchronous pre-dispatch check,
 * transport dispatch observer, and venue result observer.
 * @returns A client whose writes are fenced at the transport boundary.
 */
export function createInternalGuardedHyperLiquidClient(
  client: ExchangeClient,
  beforeDispatch: () => Promise<void>,
  onDispatchRefused?: (payload: unknown) => void,
  hooks?: InternalGuardedExchangeHooks,
): ExchangeClient {
  const {
    beforeSign,
    beforeRequestSync,
    onBeforeTransportDispatch,
    onExchangeResult,
  } = hooks ?? {};
  if (!beforeRequestSync && !onBeforeTransportDispatch) {
    return createGuardedHyperLiquidClient(
      client,
      beforeDispatch,
      onDispatchRefused,
      hooks,
    );
  }
  const { transport, wallet } = client.config_;
  const guardedWallet = beforeSign
    ? new Proxy(wallet, {
        get(target, property): unknown {
          const member: unknown = Reflect.get(target, property, target);
          if (typeof member !== 'function') {
            return member;
          }
          if (property === 'signTypedData' || property === '_signTypedData') {
            // The SDK uses the signer function's arity to identify the wallet.
            return new Proxy(member, {
              async apply(
                signer,
                _receiver,
                args: unknown[],
              ): Promise<unknown> {
                await beforeSign();
                return await Reflect.apply(signer, target, args);
              },
            });
          }
          const bound: unknown = member.bind(target);
          return bound;
        },
      })
    : wallet;
  const guardedClient = new ExchangeClient({
    ...client.config_,
    wallet: guardedWallet,
    transport: {
      isTestnet: transport.isTestnet,
      async request<Result>(
        endpoint: 'info' | 'exchange',
        payload: unknown,
        signal?: AbortSignal,
      ): Promise<Result> {
        const maxDispatchAttempts = beforeRequestSync ? 4 : 1;
        try {
          let confirmed = false;
          for (let attempt = 1; attempt <= maxDispatchAttempts; attempt += 1) {
            await beforeDispatch();
            if (!beforeRequestSync || beforeRequestSync()) {
              confirmed = true;
              break;
            }
          }
          if (!confirmed) {
            throw new Error(
              'Exchange request precondition invalidated before transport dispatch',
            );
          }
        } catch (error) {
          if (endpoint === 'exchange') {
            try {
              onDispatchRefused?.(payload);
            } catch {
              // Reporting must preserve the authoritative refusal error.
            }
          }
          throw error;
        }
        if (endpoint === 'exchange') {
          onBeforeTransportDispatch?.();
        }
        if (endpoint !== 'exchange' || !onExchangeResult) {
          return await transport.request<Result>(endpoint, payload, signal);
        }
        const answer = await transport
          .request<Result>(endpoint, payload, signal)
          .catch((error: unknown) => {
            onExchangeResult({ error });
            throw error;
          });
        onExchangeResult({ answer });
        return answer;
      },
    },
  });
  if (onBeforeTransportDispatch) {
    transportDispatchTrackedClients.add(guardedClient);
  }
  return guardedClient;
}
