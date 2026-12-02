import type {
  PositionModifyPreviewParams,
  PositionModifyPreviewResult,
  PositionPreviewValue,
} from '../types/index.js';

/** Token-size comparison tolerance (floating-point / size-decimals noise). */
const SIZE_EPSILON = 1e-10;

/** Denominators below this are treated as degenerate, never divided by. */
const DENOMINATOR_EPSILON = 1e-9;

/**
 * Market risk metadata and mark price a Lighter position preview needs, read
 * from one authoritative `orderBookDetails` row.
 */
export type LighterPreviewMarketInputs = {
  /**
   * Maintenance margin fraction as a ratio (`120` hundredths of a percent =
   * 0.012). Undefined when the market's metadata is missing.
   */
  maintenanceFraction?: number;
  /**
   * Minimum initial margin fraction as a ratio (`200` = 0.02). Undefined
   * when the market's metadata is missing.
   */
  minInitialFraction?: number;
  /**
   * Mark price from `orderBookDetails` (`mark_price`). Undefined when the
   * market's metadata is missing.
   */
  markPrice?: number;
};

/**
 * The Cross account a Lighter Cross preview draws on, as
 * `adaptCrossMarginSummaryFromLighter` builds from the account payload.
 * `null` when the figures cannot be read: liquidation is then withheld.
 */
export type LighterPreviewCrossAccount = {
  /**
   * Cross account value: collateral plus every Cross position's unrealized
   * PnL (`TAV`).
   */
  accountValue: number;
  /**
   * Maintenance margin of every Cross position, the modified one included at
   * its current notional (`MMR`).
   */
  maintenanceMargin: number;
};

export type PreviewLighterPositionModifyParams = PositionModifyPreviewParams & {
  /**
   * Collateral the venue allocated to the isolated position
   * (`allocated_margin`), or undefined when the account payload does not
   * carry a usable value.
   */
  allocatedMargin?: number;
  /** The market's risk metadata and mark price. */
  market: LighterPreviewMarketInputs;
  /** Cross account figures, or `null` when they cannot be read. */
  crossAccount: LighterPreviewCrossAccount | null;
};

const unavailable = (): PositionPreviewValue => ({ available: false });

const unavailableMissingInputs = (): PositionPreviewValue => ({
  available: false,
  reason: 'missing_inputs',
});

const available = (value: number): PositionPreviewValue => ({
  available: true,
  value,
});

const parseFiniteNumber = (value: string | null | undefined): number =>
  Number.parseFloat(value ?? '');

const isPositiveFinite = (value: number | undefined): value is number =>
  value !== undefined && Number.isFinite(value) && value > 0;

const isNonNegativeFinite = (value: number | undefined): value is number =>
  value !== undefined && Number.isFinite(value) && value >= 0;

/**
 * Initial margin fraction the venue requires for a position opened at
 * `leverage`: the larger of the user-set fraction (`1 / leverage`) and the
 * market's published minimum (`min_initial_margin_fraction / 10000`).
 *
 * @param params - Leverage the provider will set, and the market's minimum.
 * @param params.leverage - Leverage the order is margined at, at least 1.
 * @param params.minInitialFraction - Market minimum, or undefined when the
 * metadata is missing (the user-set fraction then stands alone).
 * @returns The fraction of notional held as initial margin.
 */
const initialMarginFraction = (params: {
  leverage: number;
  minInitialFraction?: number;
}): number => Math.max(1 / params.leverage, params.minInitialFraction ?? 0);

/**
 * Isolated liquidation price with the position's allocated margin as
 * collateral (Lighter's "Liquidations & LLP" model):
 *
 * `P = (s*q*entry - allocated_margin) / (q * (s - M))`
 *
 * `calculateLiquidationPrice` is the special case
 * `allocated_margin = q*entry*I`, right only for a position at entry.
 * A result of 0 or below means no price liquidates the position.
 *
 * @param params - Resulting position geometry, collateral and maintenance.
 * @param params.isLong - Whether the resulting position is long.
 * @param params.entryPrice - Resulting average entry price.
 * @param params.positionSize - Resulting absolute size in token units.
 * @param params.margin - Allocated margin after the proposed order.
 * @param params.maintenanceFraction - Market maintenance fraction (`M`).
 * @returns The liquidation price, or `null` when no positive price
 * liquidates the position or an input is unusable.
 */
export const estimateLighterIsolatedLiquidationPrice = (params: {
  isLong: boolean;
  entryPrice: number;
  positionSize: number;
  margin: number;
  maintenanceFraction: number;
}): number | null => {
  const { isLong, entryPrice, positionSize, margin, maintenanceFraction } =
    params;
  if (
    !isPositiveFinite(entryPrice) ||
    !isPositiveFinite(positionSize) ||
    !isNonNegativeFinite(margin) ||
    !Number.isFinite(maintenanceFraction) ||
    maintenanceFraction < 0
  ) {
    return null;
  }
  const side = isLong ? 1 : -1;
  const denominator = positionSize * (side - maintenanceFraction);
  if (Math.abs(denominator) < DENOMINATOR_EPSILON) {
    return null;
  }
  const liquidationPrice =
    (side * positionSize * entryPrice - margin) / denominator;
  return isPositiveFinite(liquidationPrice) ? liquidationPrice : null;
};

/**
 * Cross liquidation price of one Lighter position, holding every other Cross
 * position at its mark (Lighter's "Liquidations & LLP" model):
 *
 * `P = mark - (TAV - MMR) / (q * (s - M))`
 *
 * where `TAV` is the Cross account value (collateral plus unrealized PnL)
 * and `MMR` the maintenance margin of every Cross position, with this
 * position's size, entry and notional replaced.
 *
 * @param params - Resulting position geometry and the account's figures.
 * @param params.isLong - Whether the resulting position is long.
 * @param params.markPrice - The mark the resulting position is projected at.
 * @param params.entryPrice - Resulting average entry price.
 * @param params.positionSize - Resulting absolute size in token units.
 * @param params.maintenanceFraction - This market's maintenance fraction.
 * @param params.accountValue - Cross account value with this position
 * revalued at `markPrice` and every other position unchanged (`TAV`).
 * @param params.maintenanceMargin - Maintenance margin of every Cross
 * position with this position's notional replaced (`MMR`).
 * @returns The liquidation price, or `null` when no positive price
 * liquidates the position or an input is unusable.
 */
export const estimateLighterCrossLiquidationPrice = (params: {
  isLong: boolean;
  markPrice: number;
  entryPrice: number;
  positionSize: number;
  maintenanceFraction: number;
  accountValue: number;
  maintenanceMargin: number;
}): number | null => {
  const {
    isLong,
    markPrice,
    entryPrice,
    positionSize,
    maintenanceFraction,
    accountValue,
    maintenanceMargin,
  } = params;
  if (
    !isPositiveFinite(markPrice) ||
    !isPositiveFinite(entryPrice) ||
    !isPositiveFinite(positionSize) ||
    !Number.isFinite(maintenanceFraction) ||
    maintenanceFraction < 0 ||
    !Number.isFinite(accountValue) ||
    !isNonNegativeFinite(maintenanceMargin)
  ) {
    return null;
  }
  const side = isLong ? 1 : -1;
  const denominator = positionSize * (side - maintenanceFraction);
  if (Math.abs(denominator) < DENOMINATOR_EPSILON) {
    return null;
  }
  const liquidationPrice =
    markPrice - (accountValue - maintenanceMargin) / denominator;
  return isPositiveFinite(liquidationPrice) ? liquidationPrice : null;
};

/**
 * Projects the Lighter position that would remain after a proposed order.
 *
 * Isolated margin is the venue's `allocated_margin`: an add allocates the
 * added notional times the initial margin fraction on top of it. How the
 * venue releases allocated margin on a reduce or releases it on a flip is
 * undocumented and unverified, so those margins are withheld
 * (`missing_inputs`) rather than guessed. Cross margin is the resulting
 * notional times the initial margin fraction; Cross liquidation is
 * account-wide and priced against the Cross account's figures, with every
 * other Cross position held at its mark.
 *
 * Fees and funding are not modelled: Lighter Standard accounts (the only
 * accounts this provider serves) pay no maker or taker fees, and funding is
 * already part of the account's collateral.
 *
 * @param params - The live position, the proposed order, the market's risk
 * metadata and the account figures.
 * @returns Discriminated preview; margin and liquidation are independently
 * available, each `{ available: false }` with a reason when it cannot be
 * computed.
 */
export function previewLighterPositionModify(
  params: PreviewLighterPositionModifyParams,
): PositionModifyPreviewResult {
  const {
    position,
    direction,
    leverage,
    reduceOnly = false,
    market,
    crossAccount,
  } = params;
  const maintenanceFraction = market?.maintenanceFraction;
  // An unusable position names no modification to project.
  if (!position?.leverage) {
    return { status: 'none' };
  }
  const signedSize = parseFiniteNumber(position.size);
  const currentSize = Math.abs(signedSize);
  const currentEntry = parseFiniteNumber(position.entryPrice);
  const orderSize = parseFiniteNumber(params.size);
  const orderPrice = parseFiniteNumber(params.price);
  const fillPrice = isPositiveFinite(orderPrice) ? orderPrice : undefined;
  const currentNotional = parseFiniteNumber(position.positionValue);
  const currentMark =
    currentSize > 0 && isPositiveFinite(currentNotional)
      ? currentNotional / currentSize
      : market.markPrice;

  if (
    !Number.isFinite(signedSize) ||
    signedSize === 0 ||
    !isPositiveFinite(currentEntry) ||
    !isPositiveFinite(leverage) ||
    !isPositiveFinite(orderSize)
  ) {
    return { status: 'none' };
  }

  const openDirection: 'long' | 'short' = signedSize > 0 ? 'long' : 'short';
  const isIsolated = position.leverage.type === 'isolated';
  const currentMargin = isIsolated
    ? params.allocatedMargin
    : parseFiniteNumber(position.marginUsed);
  const currentLiquidationPrice = parseFiniteNumber(position.liquidationPrice);
  const currentSnapshot = {
    margin: isNonNegativeFinite(currentMargin)
      ? available(currentMargin)
      : unavailable(),
    liquidationPrice: isPositiveFinite(currentLiquidationPrice)
      ? available(currentLiquidationPrice)
      : unavailable(),
  };

  const isSameDirection = openDirection === direction;
  if (isSameDirection) {
    // Reduce-only in the position's own direction cannot add size and does
    // not close it, so there is no resulting position to project.
    if (reduceOnly || fillPrice === undefined) {
      return { status: 'none' };
    }
  } else if (orderSize + SIZE_EPSILON < currentSize) {
    // Decrease: the fill price is optional.
  } else if (orderSize - currentSize > SIZE_EPSILON && !reduceOnly) {
    if (fillPrice === undefined) {
      return { status: 'none' };
    }
  } else {
    return {
      status: 'full_close',
      current: currentSnapshot,
      resultingDirection: openDirection,
    };
  }

  let kind: 'increase' | 'decrease' | 'flip';
  let resultingDirection: 'long' | 'short';
  let resultingSize: number;
  let resultingEntryPrice: number;
  let resultingMarkPrice: number;
  // Defined in every branch that uses it: an increase and a flip returned
  // 'none' above without one, and a decrease projects at the current mark.
  const fill = fillPrice ?? Number.NaN;
  if (isSameDirection) {
    kind = 'increase';
    resultingDirection = openDirection;
    resultingSize = currentSize + orderSize;
    resultingEntryPrice =
      (currentSize * currentEntry + orderSize * fill) / resultingSize;
    resultingMarkPrice = fill;
  } else if (orderSize + SIZE_EPSILON < currentSize) {
    kind = 'decrease';
    resultingDirection = openDirection;
    resultingSize = currentSize - orderSize;
    resultingEntryPrice = currentEntry;
    resultingMarkPrice = fillPrice ?? currentMark ?? Number.NaN;
  } else {
    kind = 'flip';
    resultingDirection = direction;
    resultingSize = orderSize - currentSize;
    resultingEntryPrice = fill;
    resultingMarkPrice = fill;
  }

  const initialFraction = initialMarginFraction({
    leverage,
    minInitialFraction: market.minInitialFraction,
  });

  // Isolated: the venue keeps the allocated margin. Only an add's
  // allocation is documented enough to project: the added notional times
  // the initial margin fraction, on top of the existing allocation.
  const currentAllocated = params.allocatedMargin;
  let resultingMargin: number | undefined;
  if (isIsolated) {
    if (kind === 'increase' && isNonNegativeFinite(currentAllocated)) {
      resultingMargin = currentAllocated + orderSize * fill * initialFraction;
    }
  } else if (isPositiveFinite(resultingMarkPrice)) {
    resultingMargin = resultingSize * resultingMarkPrice * initialFraction;
  }

  // Cross account figures with this position's size, entry and notional
  // replaced and every other Cross position at its mark.
  let crossFigures:
    | { accountValue: number; maintenanceMargin: number }
    | undefined;
  if (
    !isIsolated &&
    crossAccount &&
    isPositiveFinite(resultingMarkPrice) &&
    isPositiveFinite(currentMark) &&
    isNonNegativeFinite(maintenanceFraction)
  ) {
    crossFigures = {
      // Revalued at the projected mark: the whole current position moves
      // from its mark to it, which realizes the closed part of a reduce
      // or flip there and prices an add's existing size there.
      // s*q*(mark' - entry) = s*q*(mark - entry) + s*q*(mark' - mark).
      accountValue:
        crossAccount.accountValue +
        signedSize * (resultingMarkPrice - currentMark),
      maintenanceMargin:
        crossAccount.maintenanceMargin -
        currentSize * currentMark * maintenanceFraction +
        resultingSize * resultingMarkPrice * maintenanceFraction,
    };
  }

  let liquidationPrice: PositionPreviewValue = unavailableMissingInputs();
  if (isIsolated) {
    if (
      resultingMargin !== undefined &&
      isNonNegativeFinite(maintenanceFraction)
    ) {
      const estimate = estimateLighterIsolatedLiquidationPrice({
        isLong: resultingDirection === 'long',
        entryPrice: resultingEntryPrice,
        positionSize: resultingSize,
        margin: resultingMargin,
        maintenanceFraction,
      });
      if (estimate === null) {
        // No positive price liquidates the resulting position.
        liquidationPrice = unavailable();
      } else {
        liquidationPrice = available(estimate);
      }
    }
  } else if (crossFigures) {
    const estimate = estimateLighterCrossLiquidationPrice({
      isLong: resultingDirection === 'long',
      markPrice: resultingMarkPrice,
      entryPrice: resultingEntryPrice,
      positionSize: resultingSize,
      maintenanceFraction: maintenanceFraction as number,
      accountValue: crossFigures.accountValue,
      maintenanceMargin: crossFigures.maintenanceMargin,
    });
    if (estimate !== null) {
      liquidationPrice = available(estimate);
    } else if (resultingDirection === 'long') {
      // A long loses at most its notional: no positive price liquidates it
      // while the account's collateral still covers the other positions.
      liquidationPrice = { available: false, reason: 'covered_by_account' };
    }
  }

  let effectiveLeverage = leverage;
  if (
    isIsolated &&
    resultingMargin !== undefined &&
    resultingMargin > 0 &&
    isPositiveFinite(resultingMarkPrice)
  ) {
    effectiveLeverage = (resultingSize * resultingMarkPrice) / resultingMargin;
  }

  return {
    status: 'open',
    kind,
    current: currentSnapshot,
    resulting: {
      direction: resultingDirection,
      size: resultingSize,
      entryPrice: resultingEntryPrice,
      leverage: effectiveLeverage,
      margin:
        resultingMargin === undefined
          ? unavailableMissingInputs()
          : available(resultingMargin),
      liquidationPrice,
    },
  };
}
