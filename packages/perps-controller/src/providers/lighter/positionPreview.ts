import {
  available,
  currentFromPosition,
  isNonNegativeFinite,
  isPositiveFinite,
  parseFiniteNumber,
  resultingLeverage,
} from '../../internal/positionModifyPreview.js';
import type { PositionModifyGeometry } from '../../internal/positionModifyPreview.js';
import type {
  PositionModifyPreviewParams,
  PositionModifyPreviewResult,
  PositionPreviewValue,
} from '../../types/index.js';
import type {
  LighterApiPosition,
  LighterSubAccount,
} from '../../types/lighter-types.js';
import {
  LIGHTER_MARGIN_FRACTION_SCALE,
  resolveLighterLeverageUpdate,
} from './margin.js';

export type LighterPositionAccount = LighterSubAccount & {
  positions: LighterApiPosition[];
};

export type LighterPreviewMarketInputs = {
  maintenanceFraction?: number;
  minInitialFraction?: number;
  markPrice?: number;
};

export type LighterPreviewCrossAccount = {
  accountValue: number;
  maintenanceMargin: number;
};

const missingInputs = { available: false, reason: 'missing_inputs' } as const;
const DENOMINATOR_EPSILON = 1e-9;

/**
 * Solve equity = maintenance as this position moves away from a reference
 * price. For isolated use entry and allocated collateral; for Cross use
 * the mark and projected account-wide equity and maintenance at that mark.
 *
 * @param params - Resulting position and account at the reference price.
 * @param params.isLong - Whether the position is long.
 * @param params.referencePrice - Entry or projected mark.
 * @param params.size - Absolute token size.
 * @param params.equity - Equity at the reference price.
 * @param params.maintenance - Maintenance requirement at the reference price.
 * @param params.fraction - Market maintenance fraction.
 * @returns A positive price, proven coverage, or insufficient inputs.
 */
function liquidationAtReference(params: {
  isLong: boolean;
  referencePrice: number;
  size: number;
  equity: number;
  maintenance: number;
  fraction: number;
}): PositionPreviewValue {
  const { isLong, referencePrice, size, equity, maintenance, fraction } =
    params;
  const denominator = size * ((isLong ? 1 : -1) - fraction);
  if (
    !isPositiveFinite(referencePrice) ||
    !Number.isFinite(equity) ||
    !isNonNegativeFinite(maintenance) ||
    !Number.isFinite(denominator) ||
    Math.abs(denominator) < DENOMINATOR_EPSILON
  ) {
    return missingInputs;
  }
  const price = referencePrice - (equity - maintenance) / denominator;
  if (isPositiveFinite(price)) {
    return available(price);
  }
  return isLong && Number.isFinite(price)
    ? { available: false, reason: 'covered_by_account' }
    : missingInputs;
}

/**
 * Apply Lighter's collateral model to the projected fill. Isolated releases
 * on reductions and flips are unverified, so neither is priced.
 * @param params - Order, geometry and validated venue inputs from one account.
 * @param params.geometry - Classification against the matching live row when available.
 * @param params.heldInitialMarginPercent - Exact initial margin percentage of the live row.
 * @param params.allocatedMargin - Collateral of the matching isolated row.
 * @param params.market - Fractions and optional streamed mark.
 * @param params.crossAccount - Cross equity and maintenance from the same snapshot.
 * @returns The preview with independently available margin and liquidation.
 */
export function previewLighterPositionModify(
  params: PositionModifyPreviewParams & {
    geometry: PositionModifyGeometry;
    heldInitialMarginPercent: number;
    allocatedMargin?: number;
    market: LighterPreviewMarketInputs;
    crossAccount?: LighterPreviewCrossAccount;
  },
): PositionModifyPreviewResult {
  const {
    geometry,
    position,
    leverage,
    market,
    crossAccount,
    allocatedMargin,
  } = params;
  if (geometry.status === 'none') {
    return geometry;
  }
  const isolated = position.leverage.type === 'isolated';
  const current = currentFromPosition({
    currentMargin: isolated
      ? allocatedMargin
      : parseFiniteNumber(position.marginUsed),
    currentLiquidationPrice: parseFiniteNumber(position.liquidationPrice),
  });
  if (geometry.status === 'full_close') {
    return { ...geometry, current };
  }
  const { kind, direction, size, entryPrice, signedSize } = geometry;
  const positionValue = parseFiniteNumber(position.positionValue);
  const mark = isPositiveFinite(positionValue)
    ? positionValue / Math.abs(signedSize)
    : market.markPrice;
  const valuationPrice = isolated ? (geometry.fillPrice ?? mark) : mark;
  const notional =
    valuationPrice === undefined ? undefined : size * valuationPrice;
  const { maintenanceFraction, minInitialFraction } = market;
  const fee = kind === 'decrease' ? 0 : params.feeAmountUsd;
  const update = resolveLighterLeverageUpdate(
    leverage,
    position.leverage.value,
  );
  let fraction: number | undefined;
  if (update === null) {
    fraction = params.heldInitialMarginPercent / 100;
  } else if (isPositiveFinite(minInitialFraction)) {
    fraction = Math.max(
      update / LIGHTER_MARGIN_FRACTION_SCALE,
      minInitialFraction,
    );
  }
  let margin: number | undefined;
  if (isPositiveFinite(fraction) && isPositiveFinite(notional)) {
    if (!isolated) {
      margin = notional * fraction;
    } else if (
      geometry.kind === 'increase' &&
      isNonNegativeFinite(allocatedMargin) &&
      isNonNegativeFinite(fee)
    ) {
      margin = Math.max(
        0,
        allocatedMargin +
          geometry.orderSize * geometry.fillPrice * fraction -
          fee,
      );
    }
  }
  let liquidationPrice: PositionPreviewValue = missingInputs;
  if (isPositiveFinite(maintenanceFraction) && maintenanceFraction <= 1) {
    const risk = {
      isLong: direction === 'long',
      size,
      fraction: maintenanceFraction,
    };
    if (isolated && isNonNegativeFinite(margin)) {
      liquidationPrice = liquidationAtReference({
        ...risk,
        referencePrice: entryPrice,
        equity: margin,
        maintenance: size * entryPrice * maintenanceFraction,
      });
    } else if (
      !isolated &&
      crossAccount &&
      isPositiveFinite(mark) &&
      isPositiveFinite(positionValue) &&
      isPositiveFinite(notional) &&
      isNonNegativeFinite(fee)
    ) {
      // A streamed mark can price margin, but cannot repair a missing
      // notional in the account's maintenance sum.
      const otherMaintenance =
        crossAccount.maintenanceMargin - positionValue * maintenanceFraction;
      if (isNonNegativeFinite(otherMaintenance)) {
        // At the mark, the net fill realizes PnL on closed size and adds
        // unrealized PnL on new size. Unchanged size keeps its existing PnL.
        const signedFill = (risk.isLong ? size : -size) - signedSize;
        liquidationPrice = liquidationAtReference({
          ...risk,
          referencePrice: mark,
          equity:
            crossAccount.accountValue +
            signedFill * (mark - (geometry.fillPrice ?? mark)) -
            fee,
          maintenance: otherMaintenance + notional * maintenanceFraction,
        });
      }
    }
  }
  return {
    status: 'open',
    kind,
    current,
    resulting: {
      direction,
      size,
      entryPrice,
      leverage:
        isolated && isPositiveFinite(notional) && isNonNegativeFinite(margin)
          ? resultingLeverage({ notional, margin, fallback: leverage })
          : leverage,
      margin: isNonNegativeFinite(margin) ? available(margin) : missingInputs,
      liquidationPrice,
    },
  };
}
