import type { MarginMode, Position } from './positions.js';
import type { PerpsProviderType } from './provider.js';

/** A Cross order to estimate with `estimateCrossLiquidation`. */
export type EstimateCrossLiquidationParams = {
  /** Venue market symbol. */
  symbol: string;
  /** Order direction. */
  direction: 'long' | 'short';
  /** Order size in base units, positive. */
  size: string;
  /** Expected fill or limit price, positive. */
  entryPrice: string;
  /** Cross leverage the order sets on the market. */
  leverage: number;
  /**
   * Fee the order pays in USD, taken from the Cross collateral at the fill.
   * Omit for an estimate without the fee. A negative or non-finite fee makes
   * the estimate `unavailable` (`missing_inputs`).
   */
  feeAmountUsd?: number;
  /** Provider that would place the order when calculations are aggregated. */
  providerId?: PerpsProviderType;
};

/**
 * Liquidation price of the Cross position an order would leave. Never a
 * rejection: `none` means no price liquidates it at the account's collateral;
 * `unavailable` says why there is no estimate (`missing_inputs`: an order or
 * market input is invalid or unknown, or the order closes the position;
 * `account_unknown`: the account could not be read or changed during the
 * read; `provider`: the provider or account mode has no Cross estimate).
 */
export type CrossLiquidationEstimate =
  | { status: 'price'; price: string }
  | { status: 'none'; reason: 'covered_by_account' }
  | {
      status: 'unavailable';
      reason: 'missing_inputs' | 'account_unknown' | 'provider';
    };

export type LiquidationPriceParams = {
  entryPrice: number;
  leverage: number;
  direction: 'long' | 'short';
  positionSize?: number; // Optional: for more accurate calculations
  marginType?: 'isolated' | 'cross'; // Optional: defaults to isolated
  asset?: string; // Optional: for asset-specific maintenance margins
  /** Provider that owns the position when calculations are aggregated. */
  providerId?: PerpsProviderType;
};

/**
 * Live position fields required to project a modify. Clients may pass a full
 * {@link Position}; extra fields are ignored.
 */
export type PositionModifyPreviewSource = Pick<
  Position,
  | 'symbol'
  | 'size'
  | 'marginUsed'
  | 'liquidationPrice'
  | 'entryPrice'
  | 'leverage'
  | 'positionValue'
  | 'maxLeverage'
  | 'providerId'
>;

/**
 * Proposed order plus the live position it would modify.
 *
 * Isolated previews apply the venue's allocation rules; Lighter withholds
 * resulting margin on reductions and flips. Cross previews price liquidation
 * against the account's Cross equity and maintenance, starting from the
 * position the account holds when a matching open row can be read.
 * Lighter requires that matching row and does not fall back to the client position.
 */
export type PositionModifyPreviewParams = {
  position: PositionModifyPreviewSource;
  /** Proposed order direction. */
  direction: 'long' | 'short';
  /** Proposed order size in token units. */
  size: string;
  /**
   * Expected fill price for a marketable order, or the resting limit price.
   * Increases and flips require a positive price; a reduce does not.
   * Scale, TWAP, and chase orders should pass the expected fill size and price;
   * this preview models a single fill.
   */
  price: string;
  /**
   * Leverage the provider will set before placing. On Hyperliquid isolated,
   * the order margins its own size; a leverage change the existing margin
   * cannot cover withholds margin and liquidation. Lighter uses the exact
   * live fraction if placement keeps it (including an explicit matching
   * mode at the same leverage); new fractions are rounded and floored at the
   * market minimum. Lighter Cross margins the result at the mark.
   */
  leverage: number;
  reduceOnly?: boolean;
  /**
   * Estimated trading fees in USD on an increase or flip. Deducted from
   * isolated margin or Cross equity, not the Cross margin requirement.
   * An omitted fee is unknown: fee-dependent values are unavailable.
   * Pass an explicit zero for a zero-fee quote. Reductions ignore the fee.
   */
  feeAmountUsd?: number;
  /**
   * Explicit venue route. Aggregated providers use this, then
   * `position.providerId`, then the default provider.
   */
  providerId?: PerpsProviderType;
};

/**
 * Why a projected value is unavailable. `covered_by_account`: no price
 * liquidates the position at the account's collateral. `missing_inputs`: an
 * input the estimate needs is unknown.
 */
export type PositionPreviewUnavailableReason =
  | 'covered_by_account'
  | 'missing_inputs';

/**
 * Independently available numeric projection. Margin can be known when
 * liquidation cannot (missing maintenance-tier data, or no liquidation risk).
 * Lighter resulting values and Hyperliquid Cross liquidation set `reason`
 * when unavailable. Current values and Hyperliquid isolated previews omit it.
 */
export type PositionPreviewValue =
  | { available: true; value: number }
  | { available: false; reason?: PositionPreviewUnavailableReason };

export type PositionModifyPreviewKind = 'increase' | 'decrease' | 'flip';

export type PositionModifyPreviewCurrent = {
  margin: PositionPreviewValue;
  liquidationPrice: PositionPreviewValue;
};

export type PositionModifyPreviewOpen = {
  status: 'open';
  kind: PositionModifyPreviewKind;
  current: PositionModifyPreviewCurrent;
  resulting: {
    direction: 'long' | 'short';
    /** Resulting token size; always > 0 for `open`. */
    size: number;
    entryPrice: number;
    /**
     * Effective isolated leverage, mark notional / resulting margin. Below the
     * selected leverage when margin kept from before a leverage rise exceeds
     * the new initial margin; the selected leverage when margin is
     * unavailable, and always for a Cross position.
     */
    leverage: number;
    margin: PositionPreviewValue;
    liquidationPrice: PositionPreviewValue;
  };
};

export type PositionModifyPreviewFullClose = {
  status: 'full_close';
  current: PositionModifyPreviewCurrent;
  /** Direction of the position being closed. */
  resultingDirection: 'long' | 'short';
};

export type PositionModifyPreviewUnsupported = {
  status: 'unsupported';
  /**
   * `cross_margin` comes only from `previewHyperLiquidIsolatedPositionModify`
   * given a Cross position; both providers project Cross via `previewPositionModify`.
   */
  reason: 'cross_margin' | 'provider';
};

export type PositionModifyPreviewNone = {
  status: 'none';
};

/**
 * Read-only post-trade position projection.
 *
 * Discriminated on `status` so a non-modifying result cannot carry a
 * flip/full-close kind, and a full close cannot report a remaining size.
 */
export type PositionModifyPreviewResult =
  | PositionModifyPreviewNone
  | PositionModifyPreviewUnsupported
  | PositionModifyPreviewFullClose
  | PositionModifyPreviewOpen;

export type MaintenanceMarginParams = {
  asset: string;
  positionSize?: number; // Optional: for tiered margin systems
  /** Provider that owns the position when calculations are aggregated. */
  providerId?: PerpsProviderType;
};

/** Market and optional route whose current margin-mode lock is requested. */
export type GetMarginModeLockParams = {
  /** Provider-specific market identifier, including any routing prefix. */
  symbol: string;
  providerId?: PerpsProviderType;
};

/** What fixes the asset's margin mode on the venue. */
export type MarginModeLockReason = 'position' | 'open_order';

/** Reasons the current margin-mode lock cannot be reported. */
export type MarginModeLockUnavailableReason =
  | 'provider_unavailable'
  | 'provider_not_found'
  | 'provider_not_routable'
  | 'not_implemented';

/**
 * Margin mode an asset is bound to on the venue. `locked` means an open
 * position or resting order/TWAP fixes the mode, so orders in the other mode
 * are rejected; `unlocked` means nothing currently fixes the mode. It does not
 * mean the market supports Cross: use `supportedMarginModes` from
 * `getOrderCapabilities` for that.
 */
export type PerpsMarginModeLock =
  | Readonly<{
      status: 'locked';
      providerId: PerpsProviderType;
      marginMode: MarginMode;
      reason: MarginModeLockReason;
    }>
  | Readonly<{ status: 'unlocked'; providerId: PerpsProviderType }>
  | Readonly<{
      status: 'unavailable';
      providerId?: PerpsProviderType;
      reason: MarginModeLockUnavailableReason;
    }>;

/** Isolated position whose margin adjustment limits are requested. */
export type GetMarginAdjustmentLimitsParams = {
  /** Provider-specific market identifier, including any routing prefix. */
  symbol: string;
  providerId?: PerpsProviderType;
};

/**
 * Why margin adjustment limits cannot be reported: no position on the market
 * (`no_isolated_position`), a position that does not use isolated margin, so
 * margin editing does not apply (`not_isolated`), an account that changed or
 * could not be read consistently, or a provider (or account mode) that cannot
 * answer.
 */
export type MarginAdjustmentLimitsUnavailableReason =
  | 'no_isolated_position'
  | 'not_isolated'
  | 'account_unknown'
  | 'provider';

/**
 * Why no margin can leave an isolated position: the market does not allow
 * removing isolated margin, so the user has to reduce the position instead.
 */
export type MarginRemovalBlockedReason = 'reduce_position';

/**
 * Margin the venue lets an isolated position take in (`maxAdd`) and release
 * (`maxRemove`), in USD as decimal strings. `maxAdd` never exceeds the
 * account's free margin. `removeBlockedReason` is set when the market forbids
 * any removal.
 */
export type MarginAdjustmentLimits =
  | {
      status: 'available';
      maxAdd: string;
      maxRemove: string;
      removeBlockedReason?: MarginRemovalBlockedReason;
    }
  | { status: 'unavailable'; reason: MarginAdjustmentLimitsUnavailableReason };
