import type {
  CrossLiquidationEstimate,
  CrossMarginSummary,
  Position,
} from '../../types/index.js';

/** Why a Cross estimate is unavailable. */
export type CrossLiquidationUnavailable = Extract<
  CrossLiquidationEstimate,
  { status: 'unavailable' }
>;

export const crossLiquidationUnavailable = (
  reason: CrossLiquidationUnavailable['reason'],
): CrossLiquidationUnavailable => ({ status: 'unavailable', reason });

/** Cross inputs for an order, from the live streams or a venue read. */
export type CrossMarginContext = {
  status: 'ok';
  summary: CrossMarginSummary | undefined;
  spotCollateral: string | undefined;
  /** The account's open position in the market, if any. */
  position: Position | undefined;
  /** Standard HIP-3 DEX only: the DEX's withdrawable balance. */
  withdrawable?: number;
};
