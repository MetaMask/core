import type { Hex } from '@metamask/byte-utils';
import { hasProperty } from '@metamask/type-utils';
import { HyperliquidError } from '@nktkas/hyperliquid';

import { PERPS_ERROR_CODES } from '../../perpsErrorCodes.js';
import type { SDKOrderParams } from '../../types/hyperliquid-types.js';
import type { MarginMode, OrderParams } from '../../types/index.js';
import type { OrderType } from '../../types/perps-types.js';
import { normalizeHyperLiquidError } from '../../utils/errorUtils.js';
import type { Hip3TransferInfo } from './collateral.js';
import type { BuilderFeeSetupContext } from './fees.js';
import { isStatusObject } from './responses.js';
import type { AccountSupportContext } from './session.js';

/**
 * Read a complete cancel response from an SDK `ApiRequestError`.
 *
 * The SDK throws when any cancel entry is an error, including the benign
 * already-gone response that confirms an order is no longer live.
 *
 * @param error - Error thrown by an exchange cancel method.
 * @param expectedStatusCount - Number of cancel requests submitted.
 * @returns The per-request statuses, or undefined for another error shape.
 */
export const getCancelStatusesFromError = (
  error: unknown,
  expectedStatusCount: number,
): unknown[] | undefined => {
  if (
    !(error instanceof HyperliquidError) ||
    error.name !== 'ApiRequestError' ||
    !hasProperty(error, 'response')
  ) {
    return undefined;
  }

  const result = error.response;
  if (!isStatusObject(result) || result.status !== 'ok') {
    return undefined;
  }
  const { response } = result;
  if (
    !isStatusObject(response) ||
    response.type !== 'cancel' ||
    !isStatusObject(response.data) ||
    !Array.isArray(response.data.statuses) ||
    response.data.statuses.length !== expectedStatusCount
  ) {
    return undefined;
  }

  return response.data.statuses;
};

/**
 * What happened to one order a cancel was asked to remove.
 *
 * `Cancelled` and `Gone` both mean nothing of it is resting, which is all a
 * caller asked for; only `Refused` leaves an order behind.
 */
export const enum CancelChildOutcome {
  Cancelled = 'cancelled',
  Gone = 'gone',
  Refused = 'refused',
}

export type ExchangeCancelRequest = { a: number; o: number };

export type ExchangeCancelByCloidRequest = { asset: number; cloid: Hex };

export type CancelOrderBatchOutcome = {
  remainingOrderIds: number[];
  cancelledOrderIds: number[];
  responseComplete: boolean;
  // KEYRING_LOCKED when the signer could not sign the request. The venue
  // reports it per entry, so entries it did cancel still count as cancelled.
  // A wallet that failed to sign before dispatch gives its signing failure,
  // and nothing was cancelled.
  signerFailure?: Error;
};

export type OrderPlacementOutcome = {
  orderId: string;
  state: 'resting' | 'filled';
};

/**
 * Classify one entry of a cancel response.
 *
 * @param status - A single status from the exchange's cancel response.
 * @returns Whether the order was cancelled, was already gone, or still rests.
 */
export const classifyCancelStatus = (status: unknown): CancelChildOutcome => {
  if (status === 'success') {
    return CancelChildOutcome.Cancelled;
  }

  const message =
    isStatusObject(status) && typeof status.error === 'string'
      ? status.error
      : '';

  return normalizeHyperLiquidError(message).errorCode ===
    PERPS_ERROR_CODES.ORDER_NO_LONGER_OPEN
    ? CancelChildOutcome.Gone
    : CancelChildOutcome.Refused;
};

export type PrepareAssetForTradingParams = {
  symbol: string;
  assetId: number;
  leverage?: number;
  marginMode?: OrderParams['marginMode'];
  accountContext: AccountSupportContext;
};

export type LeverageWriteLedger = {
  totalStarts: number;
  startsBySetting: Map<string, number>;
};

export type InFlightLeverageWrite = {
  promise: Promise<void>;
  settingKey: string;
  hadConflictingOverlap: boolean;
};

export type OrderLeverageGuard = {
  symbol: string;
  assetId: number;
  leverage: number;
  marginMode: MarginMode;
  accountContext: AccountSupportContext;
  otherSettingWriteCount: number;
  appliedLocally: boolean;
  isStillValidSync: () => boolean;
};

/**
 * Internal signal thrown at the transport dispatch boundary when an order's
 * leverage guard is invalidated before `transport.request`. Refusing dispatch
 * releases the SDK's per-wallet execution semaphore so the caller can safely
 * send `updateLeverage` and re-sign the order outside the lock.
 */
export class OrderLeverageInvalidatedError extends Error {
  constructor(symbol: string) {
    super(`Order leverage invalidated before order dispatch for ${symbol}`);
    this.name = 'OrderLeverageInvalidatedError';
  }
}

export type SubmitOrderWithRollbackParams = {
  orders: SDKOrderParams[];
  grouping: 'na' | 'normalTpsl' | 'positionTpsl';
  isHip3Order: boolean;
  dexName: string | null;
  transferInfo: Hip3TransferInfo | null;
  symbol: string;
  assetId: number;
  chargesMetamaskBuilderFee: boolean;
  accountContext: AccountSupportContext;
  builderFeeSetupContext?: BuilderFeeSetupContext;
  leverageGuard?: OrderLeverageGuard;
};

export type HandleOrderErrorParams = {
  error: unknown;
  symbol: string;
  orderType: OrderType;
  isBuy: boolean;
  reportFailure: boolean;
};
