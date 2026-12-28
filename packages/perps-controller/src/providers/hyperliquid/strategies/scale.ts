import { isHexString } from '@metamask/byte-utils';
import type { Hex } from '@metamask/byte-utils';
import { hasProperty } from '@metamask/type-utils';
import { HyperliquidError } from '@nktkas/hyperliquid';
import { BigNumber } from 'bignumber.js';
import { v4 as uuidv4 } from 'uuid';

import { parseBigNumber } from '../../../internal/parseBigNumber.js';
import { HYPERLIQUID_SCALE_CLOID_MARKER } from '../../../utils/hyperLiquidAdapter.js';
import { isStatusObject } from '../responses.js';

export type ScaleBulkOrderResponse = {
  status: 'ok';
  response: {
    type: 'order';
    data: { statuses: unknown[] };
  };
};

export type ScaleBulkOrderStatus =
  | { kind: 'accepted'; state: 'resting'; orderId: string }
  | {
      kind: 'accepted';
      state: 'filled';
      orderId: string;
      averagePrice: string;
      filledSize: string;
    }
  | { kind: 'accepted'; state: 'waitingForFill' | 'waitingForTrigger' }
  | { kind: 'error'; error: string };

/**
 * Parse every status the HyperLiquid bulk order API can return for a Scale
 * rung. Unknown or malformed statuses are not exchange rejections.
 *
 * @param status - One status from a bulk order response.
 * @returns The classified status, or undefined when it is malformed.
 */
export const parseScaleBulkOrderStatus = (
  status: unknown,
): ScaleBulkOrderStatus | undefined => {
  if (status === 'waitingForFill' || status === 'waitingForTrigger') {
    return { kind: 'accepted', state: status };
  }

  if (!isStatusObject(status) || Object.keys(status).length !== 1) {
    return undefined;
  }

  if (hasProperty(status, 'error')) {
    return typeof status.error === 'string'
      ? { kind: 'error', error: status.error }
      : undefined;
  }

  if (hasProperty(status, 'resting')) {
    const order = status.resting;
    if (
      isStatusObject(order) &&
      typeof order.oid === 'number' &&
      Number.isSafeInteger(order.oid) &&
      order.oid >= 0
    ) {
      return {
        kind: 'accepted',
        state: 'resting',
        orderId: order.oid.toString(),
      };
    }
  }

  if (hasProperty(status, 'filled')) {
    const order = status.filled;
    if (
      isStatusObject(order) &&
      typeof order.oid === 'number' &&
      Number.isSafeInteger(order.oid) &&
      order.oid >= 0 &&
      typeof order.avgPx === 'string' &&
      parseBigNumber(order.avgPx).isFinite() &&
      new BigNumber(order.avgPx).gt(0) &&
      typeof order.totalSz === 'string' &&
      parseBigNumber(order.totalSz).isFinite() &&
      new BigNumber(order.totalSz).gt(0)
    ) {
      return {
        kind: 'accepted',
        state: 'filled',
        orderId: order.oid.toString(),
        averagePrice: order.avgPx,
        filledSize: order.totalSz,
      };
    }
  }

  return undefined;
};

/**
 * Recover a structurally valid bulk order response that the pinned SDK wraps
 * in an `ApiRequestError`.
 *
 * @param error - The SDK error thrown by `ExchangeClient.order`.
 * @param expectedStatusCount - Number of Scale rungs submitted.
 * @returns The complete bulk order response, or undefined for any other error.
 */
export const getScaleBulkOrderResponseFromError = (
  error: unknown,
  expectedStatusCount: number,
): ScaleBulkOrderResponse | undefined => {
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
  if (!isStatusObject(response) || response.type !== 'order') {
    return undefined;
  }

  const { data } = response;
  if (!isStatusObject(data)) {
    return undefined;
  }

  const { statuses } = data;
  if (!Array.isArray(statuses) || statuses.length !== expectedStatusCount) {
    return undefined;
  }

  return result as ScaleBulkOrderResponse;
};

/**
 * A scale placement's rungs, exactly as they will be submitted.
 *
 * Built and checked before anything is signed, so the sizes and prices the
 * venue sees are the ones the minimums were applied to.
 */
export type ScaleLadder = {
  prices: string[];
  sizes: string[];
};

export type ScaleOrderIdentity = {
  groupId: string;
  clientOrderIds: Hex[];
};

/**
 * A scale ladder's children, held so the group can be cancelled as one.
 *
 * The group can be rebuilt from open orders because each rung carries the
 * same recoverable group identity in its venue client-order ID.
 */
export type ScaleOrderGroup = {
  symbol: string;
  orderIds: string[];
  clientOrderIds: Hex[];
};

/**
 * Create one recoverable identity for a Scale ladder and one venue CLOID per
 * rung. HyperLiquid requires every CLOID to be unique, so the last byte holds
 * the rung index while the preceding 15 bytes identify the shared group.
 *
 * The byte right after the Scale marker is reserved for the subscription flag
 * byte and is always zeroed here. Random entropy in that position would set the
 * `fee_reduction_applied` bit roughly half the time, so an unmarked ladder would
 * decode downstream as a waived one.
 *
 * @param count - Number of ladder rungs.
 * @returns The public group handle and venue client order IDs.
 */
export const createScaleOrderIdentity = (count: number): ScaleOrderIdentity => {
  const groupKey = `${HYPERLIQUID_SCALE_CLOID_MARKER}00${uuidv4()
    .replace(/-/gu, '')
    .slice(0, 20)}`;
  const clientOrderIds = Array.from({ length: count }, (_, index) => {
    const clientOrderId: Hex = `0x${groupKey}${index
      .toString(16)
      .padStart(2, '0')}`;
    if (!isHexString(clientOrderId)) {
      throw new Error('Failed to create Scale client order ID');
    }
    return clientOrderId;
  });
  return { groupId: `scale:${groupKey}`, clientOrderIds };
};
