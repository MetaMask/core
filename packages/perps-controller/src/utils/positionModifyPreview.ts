import type {
  PositionModifyPreviewParams,
  PositionModifyPreviewCurrent,
  PositionPreviewValue,
} from '../types/index.js';

/** Token-size comparison tolerance for venue rounding. */
export const SIZE_EPSILON = 1e-10;

export const unavailable = (): PositionPreviewValue => ({ available: false });

export const available = (value: number): PositionPreviewValue => ({
  available: true,
  value,
});

export const parseFiniteNumber = (value: string | null | undefined): number =>
  Number.parseFloat(value ?? '');

export const isPositiveFinite = (value: number | undefined): value is number =>
  value !== undefined && Number.isFinite(value) && value > 0;

export const isNonNegativeFinite = (
  value: number | undefined,
): value is number =>
  value !== undefined && Number.isFinite(value) && value >= 0;

export const currentFromPosition = (params: {
  currentMargin: number | undefined;
  currentLiquidationPrice: number;
}): PositionModifyPreviewCurrent => ({
  margin: isNonNegativeFinite(params.currentMargin)
    ? available(params.currentMargin)
    : unavailable(),
  liquidationPrice: isPositiveFinite(params.currentLiquidationPrice)
    ? available(params.currentLiquidationPrice)
    : unavailable(),
});

export const resultingLeverage = (params: {
  notional: number;
  margin: number | undefined;
  fallback: number;
}): number => {
  if (params.margin !== undefined && params.margin > 0 && params.notional > 0) {
    return params.notional / params.margin;
  }
  return params.fallback;
};

type Direction = PositionModifyPreviewParams['direction'];

type OpenGeometry = {
  status: 'open';
  direction: Direction;
  size: number;
  entryPrice: number;
  signedSize: number;
  orderSize: number;
} & (
  | { kind: 'increase' | 'flip'; fillPrice: number }
  | { kind: 'decrease'; fillPrice?: number }
);

export type PositionModifyGeometry =
  | { status: 'none' }
  | { status: 'full_close'; resultingDirection: Direction }
  | OpenGeometry;

/**
 * Classify a single fill without assuming a venue's collateral or mark model.
 * @param params - Existing position and proposed order.
 * @param options - Allow an opening order from flat for new-order projections.
 * @param options.allowOpening - Whether a flat position may open.
 * @returns Resulting position geometry, independent of account risk data.
 */
export function classifyPositionModify(
  params: PositionModifyPreviewParams,
  options: { allowOpening?: boolean } = {},
): PositionModifyGeometry {
  const { direction, reduceOnly, position } = params;
  const signedSize = parseFiniteNumber(position.size);
  const currentSize = Math.abs(signedSize);
  const entry = parseFiniteNumber(position.entryPrice);
  const orderSize = parseFiniteNumber(params.size);
  const price = parseFiniteNumber(params.price);
  const fillPrice = isPositiveFinite(price) ? price : undefined;
  if (
    !Number.isFinite(signedSize) ||
    (currentSize === 0 ? !options.allowOpening : !isPositiveFinite(entry)) ||
    !isPositiveFinite(params.leverage) ||
    !isPositiveFinite(orderSize)
  ) {
    return { status: 'none' };
  }
  let openDirection = direction;
  if (signedSize !== 0) {
    openDirection = signedSize > 0 ? 'long' : 'short';
  }
  if (direction === openDirection) {
    if (reduceOnly || fillPrice === undefined) {
      return { status: 'none' };
    }
    const size = currentSize + orderSize;
    const entryPrice =
      ((currentSize === 0 ? 0 : currentSize * entry) + orderSize * fillPrice) /
      size;
    return isPositiveFinite(size) && isPositiveFinite(entryPrice)
      ? {
          status: 'open',
          kind: 'increase',
          signedSize,
          orderSize,
          direction,
          size,
          entryPrice,
          fillPrice,
        }
      : { status: 'none' };
  }
  if (orderSize + SIZE_EPSILON < currentSize) {
    return {
      status: 'open',
      kind: 'decrease',
      signedSize,
      orderSize,
      direction: openDirection,
      size: currentSize - orderSize,
      entryPrice: entry,
      fillPrice,
    };
  }
  const leftover = orderSize - currentSize;
  if (leftover > SIZE_EPSILON && !reduceOnly) {
    return fillPrice === undefined
      ? { status: 'none' }
      : {
          status: 'open',
          kind: 'flip',
          signedSize,
          orderSize,
          direction,
          size: leftover,
          entryPrice: fillPrice,
          fillPrice,
        };
  }
  return { status: 'full_close', resultingDirection: openDirection };
}
