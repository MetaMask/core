import type { InfoClient } from '@nktkas/hyperliquid';

import type { FeeCalculationParams, OrderParams } from '../../types/index.js';
import type { OrderType } from '../../types/perps-types.js';
import { ensureError } from '../../utils/errorUtils.js';
import type { TradingActionContext } from './session.js';

// Builder fee approval refusals the venue repeats whoever signs, such as a
// builder without funds: signing the approval again cannot help.
export const BUILDER_FEE_REFUSALS = ['builder has insufficient balance'];

/**
 * The venue's refusal of a builder fee approval that signing again cannot
 * fix.
 *
 * @param error - The approval error.
 * @returns The venue's message, or undefined for another error.
 */
export function getBuilderFeeRefusal(error: unknown): string | undefined {
  const { message } = ensureError(error, 'HyperLiquidProvider.builderFee');
  const lower = message.toLowerCase();
  return BUILDER_FEE_REFUSALS.some((refusal) => lower.includes(refusal))
    ? message
    : undefined;
}

export type BuilderFeeSetupContext = {
  network: 'testnet' | 'mainnet';
  userAddress: string;
  builderAddress: string;
};

export type BuilderFeeTradingActionContext = TradingActionContext & {
  builderFeeSetupContext: BuilderFeeSetupContext;
};

export type BuilderOrderContext = { b: string; f: number };

/** An account's fees as the venue answers. */
export type UserFeesResponse = Awaited<ReturnType<InfoClient['userFees']>>;

export type HyperLiquidOrderFeeContext =
  | Readonly<OrderParams>
  | Readonly<FeeCalculationParams>;

export type HyperLiquidOrderFeePolicy = Readonly<{
  chargesMetamaskBuilderFee: boolean;
}>;

export const MAX_API_FEE_RATE = 1;
export const MAX_API_FEE_DISCOUNT = 1;

/**
 * Fee applicability by canonical order type.
 *
 * The configuration type makes this map exhaustive, so a new order type cannot
 * inherit a builder-fee policy accidentally. HyperLiquid's dedicated TWAP
 * action has no builder field. Every other standalone placement uses an order
 * action that can carry one builder context. This policy is deliberately not a
 * constructor or order input. A future backend policy must be resolved inside
 * the provider from its trusted source rather than accepted from a client.
 */
export const HYPERLIQUID_ORDER_FEE_CONFIG = {
  market: { chargesMetamaskBuilderFee: true },
  limit: { chargesMetamaskBuilderFee: true },
  stop_market: { chargesMetamaskBuilderFee: true },
  stop_limit: { chargesMetamaskBuilderFee: true },
  take_profit_market: { chargesMetamaskBuilderFee: true },
  take_profit_limit: { chargesMetamaskBuilderFee: true },
  twap: { chargesMetamaskBuilderFee: false },
  scale: { chargesMetamaskBuilderFee: true },
  chase: { chargesMetamaskBuilderFee: true },
} satisfies Record<OrderType, HyperLiquidOrderFeePolicy>;
