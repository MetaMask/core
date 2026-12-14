/**
 * Guard for routing Lighter builder calls to a registered provider.
 * Separated from `PerpsController.ts`, which admits no new top-level
 * declarations.
 */

import type { PerpsProvider } from '../types/index.js';

export type LighterBuilderProvider = PerpsProvider &
  Required<
    Pick<
      PerpsProvider,
      | 'getDepositDescriptor'
      | 'getWithdrawRequiredAsset'
      | 'updateDepositAmount'
      | 'isDepositAccountCreation'
    >
  >;

/**
 * Whether a registered provider is the Lighter provider and owns the pure L1
 * deposit/withdraw builders. Another venue with same-named methods never
 * receives a Lighter builder call.
 *
 * @param provider - A registered provider.
 * @returns True when the provider is Lighter with `getDepositDescriptor`.
 */
export const isLighterBuilderProvider = (
  provider: PerpsProvider,
): provider is LighterBuilderProvider =>
  provider.protocolId === 'lighter' &&
  typeof (provider as Partial<PerpsProvider>).getDepositDescriptor ===
    'function';
