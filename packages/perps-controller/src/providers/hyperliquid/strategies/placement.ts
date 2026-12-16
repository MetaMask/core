import { HYPERLIQUID_TWAP_LIMITS } from '../../../constants/perpsConfig.js';
import { PERPS_ERROR_CODES } from '../../../perpsErrorCodes.js';
import type { OrderParams } from '../../../types/index.js';
import type { OrderType } from '../../../types/perps-types.js';
import type { StrategyOrderValidationParams } from '../../../utils/hyperLiquidValidation.js';
import type { Hip3TransferInfo } from '../collateral.js';
import type { BuilderOrderContext } from '../fees.js';
import type { OrderLeverageGuard } from '../orders.js';
import type { AccountSupportContext } from '../session.js';
import type { ScaleLadder } from './scale.js';

/**
 * Narrow order params down to their strategy fields.
 *
 * Both validation entry points forward exactly this group, so a field added to
 * `StrategyOrderValidationParams` reaches both of them or neither.
 *
 * @param params - Order parameters.
 * @returns The strategy fields, as validation takes them.
 */
export const pickStrategyParams = (
  params: OrderParams,
): StrategyOrderValidationParams => ({
  twapDuration: params.twapDuration,
  twapRandomize: params.twapRandomize,
  scaleMinPrice: params.scaleMinPrice,
  scaleMaxPrice: params.scaleMaxPrice,
  scaleNumOrders: params.scaleNumOrders,
  scaleSkew: params.scaleSkew,
  chaseIntervalMs: params.chaseIntervalMs,
  chaseMaxDurationMs: params.chaseMaxDurationMs,
  chaseMaxRepricings: params.chaseMaxRepricings,
  chaseMaxDistanceBps: params.chaseMaxDistanceBps,
});

/**
 * Check a strategy placement's notional against the minimum the venue will
 * actually apply to it.
 *
 * The per-order minimum is charged against each order the venue receives, and a
 * strategy placement does not send one order:
 *
 * A `twap` is a single instruction the venue slices itself, so it is bounded by
 * the venue's own documented minimum for a TWAP rather than by the per-order
 * minimum that `validateOrder` has already applied.
 *
 * `scale` is deliberately absent. Its rungs are the orders the venue charges
 * the minimum against, and their sizes come from flooring onto the asset's size
 * grid with the remainder landing on the first rung — none of which is knowable
 * without `szDecimals`, which this check does not have. Every approximation
 * available here is unsound in one direction or the other, and the one that was
 * here rejected ladders whose submitted rungs all cleared the minimum.
 * `#buildScaleLadder` applies the exact per-rung check against the real grid
 * sizes, and it runs before anything is signed, so nothing is lost by leaving
 * the question to it.
 *
 * `chase` is absent too: it rests one order at a time, so the per-order minimum
 * the caller has already been checked against is the right bound.
 *
 * @param params - Notional parameters.
 * @param params.orderType - The order placement type.
 * @param params.orderValueUSD - Total notional of the placement, in USD.
 * @returns Validation result with isValid flag and optional error message.
 */
export const validateStrategyNotional = (params: {
  orderType?: OrderType;
  orderValueUSD: number;
}): { isValid: boolean; error?: string } => {
  const { orderType, orderValueUSD } = params;

  if (orderType === 'twap') {
    return orderValueUSD < HYPERLIQUID_TWAP_LIMITS.MinNotionalUsd
      ? {
          isValid: false,
          error: PERPS_ERROR_CODES.ORDER_TWAP_NOTIONAL_TOO_SMALL,
        }
      : { isValid: true };
  }

  return { isValid: true };
};

/**
 * What every strategy placement needs before it can talk to the exchange.
 *
 * The single-order path derives the same values inline; strategy placements
 * share them through `#prepareStrategyPlacement` so the three of them cannot
 * drift apart on validation, readiness, or leverage.
 */
export type StrategyPlacementContext = {
  accountContext: AccountSupportContext;
  assetId: number;
  szDecimals: number;
  formattedSize: string;
  builder?: BuilderOrderContext;
  dexName: string | null;
  network: 'testnet' | 'mainnet';
  transferInfo: Hip3TransferInfo | null;
  userAddress: string;
  /** The validated ladder a scale placement submits; absent for other types. */
  ladder?: ScaleLadder;
  /** Leverage guard from `#prepareAssetForTrading`, re-verified at dispatch. */
  leverageGuard?: OrderLeverageGuard;
};
